import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Button, View, ViewBody, ViewMessage } from './ui/index.js';

/* Debug log of the app server (GET /api/logs, see lib/log.js): every SQL
   query with its duration and row count, every API request, and audit
   events. Polls only while open; newer entries are fetched incrementally. */
const POLL_MS = 1000;
const KINDS = [
  { id: 'all', label: 'All' },
  { id: 'query', label: 'Queries' },
  { id: 'request', label: 'Requests' },
  { id: 'audit', label: 'Audit' },
  { id: 'error', label: 'Errors' },
];
const MAX_KEPT = 2000;

const time = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour12: false }) + `.${iso.slice(20, 23)}`;
const duration = (ms) => (ms == null ? '' : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms * 10) / 10} ms`);

function summary(e) {
  if (e.kind === 'query') return e.sql.replace(/\s+/g, ' ');
  if (e.kind === 'request') return `${e.method} ${e.path}${e.status ? ` → ${e.status}` : ''}${e.database ? ` · ${e.user}@${e.server}/${e.database}` : ''}`;
  return e.message;
}

function meta(e) {
  if (e.kind === 'query') return [e.database, e.error ? e.code || 'error' : e.rows != null && `${e.rows} rows`, duration(e.ms)].filter(Boolean).join(' · ');
  if (e.kind === 'request') return duration(e.ms);
  return e.source || '';
}

const Entry = memo(function Entry({ entry: e, open, onToggle }) {
  return (
    <li className={`log-entry ${e.kind} ${e.level}${open ? ' open' : ''}`}>
      <button type="button" className="log-row" aria-expanded={open} onClick={() => onToggle(e.id)}>
        <span className="log-time">{time(e.time)}</span>
        <span className="log-kind">{e.kind}</span>
        <span className="log-summary">{summary(e)}</span>
        <span className="log-meta">{meta(e)}</span>
      </button>
      {open && (
        <div className="log-details">
          {e.kind === 'query' && <pre className="log-sql">{e.sql}</pre>}
          {e.params && <div><b>Parameters</b> {e.params.map((p, i) => <code key={i}>${i + 1} = {p}</code>)}</div>}
          {e.error && <div className="log-error">{e.error}</div>}
          <dl>
            {Object.entries(e).filter(([k]) => !['sql', 'params', 'error', 'kind', 'level', 'message', 'id'].includes(k) && e[k] != null).map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>
            ))}
          </dl>
        </div>
      )}
    </li>
  );
});

export default function LogsPanel({ open, onClose }) {
  const [entries, setEntries] = useState([]);
  const [kind, setKind] = useState('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState(null);
  const lastId = useRef(0);
  const bodyRef = useRef(null);
  const stick = useRef(true); // follow new entries while scrolled to the bottom

  useEffect(() => {
    if (!open || paused) return undefined;
    let stopped = false;
    let timer;
    const poll = async () => {
      try {
        const res = await fetch(`/api/logs?after=${lastId.current}`);
        const { entries: fresh = [] } = await res.json();
        if (stopped) return;
        setError(null);
        if (fresh.length) {
          lastId.current = fresh[fresh.length - 1].id;
          setEntries((list) => [...list, ...fresh].slice(-MAX_KEPT));
        }
      } catch {
        if (!stopped) setError("Can't reach the app server.");
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [open, paused]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => (kind === 'all' || (kind === 'error' ? e.level === 'error' : e.kind === kind))
      && (!q || JSON.stringify(e).toLowerCase().includes(q)));
  }, [entries, kind, search]);

  useEffect(() => {
    const el = bodyRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown]);

  const toggle = (id) => setExpanded((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const clear = async () => {
    await fetch('/api/logs/clear', { method: 'POST' }).catch(() => {});
    setEntries([]);
    setExpanded(new Set());
  };

  const exportLog = () => {
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `erd-viewer-log-${new Date().toISOString().slice(0, 19)}.json` });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const counts = useMemo(() => ({
    query: entries.filter((e) => e.kind === 'query').length,
    error: entries.filter((e) => e.level === 'error').length,
  }), [entries]);

  return (
    <View
      id="logs-panel"
      title="Logs"
      subtitle={`${counts.query} queries · ${counts.error} errors`}
      actions={<>
        <Button variant="link" onClick={() => setPaused((p) => !p)}>{paused ? 'Resume' : 'Pause'}</Button>
        <Button variant="link" onClick={exportLog} disabled={!entries.length}>Export</Button>
        <Button variant="link" onClick={clear}>Clear</Button>
      </>}
      onClose={onClose}
      closeLabel="Close logs"
      aria-label="Logs"
    >
      <div className="log-filters">
        <div className="log-kinds" role="group" aria-label="Show">
          {KINDS.map((k) => (
            <button key={k.id} type="button" className={kind === k.id ? 'active' : undefined} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</button>
          ))}
        </div>
        <input className="ui-input log-search" type="search" placeholder="Filter…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Filter the log" />
      </div>
      <ViewBody ref={bodyRef} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
        {error && <ViewMessage>{error}</ViewMessage>}
        {!error && !shown.length && <ViewMessage>{entries.length ? 'Nothing matches the filter.' : 'No activity yet. Queries and requests appear here as they run.'}</ViewMessage>}
        <ol className="log-list">
          {shown.map((e) => <Entry key={e.id} entry={e} open={expanded.has(e.id)} onToggle={toggle} />)}
        </ol>
      </ViewBody>
    </View>
  );
}
