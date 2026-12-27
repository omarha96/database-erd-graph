import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Button, IconButton, View, ViewBody, ViewMessage } from './ui/index.js';

const PAGE_SIZES = [25, 50, 100, 200];
const SEARCH_DELAY_MS = 300;
const NUMERIC = /^(smallint|integer|bigint|numeric|real|double precision|money)/;
const fmt = (n) => n.toLocaleString();

const COLLAPSED = 44; // px: a collapsed column shows only an ellipsis
const MIN_WIDTH = 36;
const MAX_WIDTH = 1200;
const sized = (w) => (w ? { width: w, minWidth: w, maxWidth: w } : undefined);

/* The drag handle on a header's right edge: drag to resize the column,
   double-click to collapse it, or to restore a collapsed one. */
function ResizeHandle({ name, onResize }) {
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const th = e.currentTarget.parentElement;
    const start = th.offsetWidth;
    const from = e.clientX;
    let frame = 0;
    let width = null;
    const apply = () => { frame = 0; if (width !== null) onResize(name, width); };
    const move = (ev) => {
      width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, start + ev.clientX - from));
      if (!frame) frame = requestAnimationFrame(apply); // at most one update per frame
    };
    const up = () => {
      cancelAnimationFrame(frame);
      apply(); // the final width, even if no frame ran yet
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <span
      className="col-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize column ${name}`}
      title="Drag to resize · double-click to collapse or restore"
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => { e.stopPropagation(); onResize(name, 'toggle'); }}
    />
  );
}

/* Memoized so typing in the search box doesn't re-render every cell. */
const Grid = memo(function Grid({ result, widths, onResize }) {
  const { columns, rows, page, pageSize } = result;
  const styles = columns.map((c) => sized(widths[c.name]));
  return (
    <table className="data-grid">
      <thead>
        <tr>
          <th className="row-number" scope="col"><span className="sr-only">Row</span></th>
          {columns.map((c, j) => (
            <th
              key={c.name}
              scope="col"
              className={[NUMERIC.test(c.type) && 'numeric', widths[c.name] === COLLAPSED && 'collapsed'].filter(Boolean).join(' ') || undefined}
              style={styles[j]}
              title={c.name}
            >
              {c.name}
              {c.pk && <span className="key pk">PK</span>}
              <span className="erd-col-type">{c.type}</span>
              <ResizeHandle name={c.name} onResize={onResize} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            <td className="row-number">{fmt(page * pageSize + i + 1)}</td>
            {row.map((value, j) => (
              <td
                key={columns[j].name}
                className={value === null ? 'null' : NUMERIC.test(columns[j].type) ? 'numeric' : undefined}
                style={styles[j]}
                title={value ?? undefined}
              >
                {value ?? 'NULL'}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
});

/* Records of the selected table, one page at a time. `fetchRows` is null
   when the diagram isn't backed by a live database. Mounted with the
   table name as key, so search and page reset with the table. */
function DataPanel({ table, fetchRows: fetcher, snapshot, onClose }) {
  const fetchRows = table ? fetcher : null;
  const [input, setInput] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const inputRef = useRef(null);
  const searchButtonRef = useRef(null);
  const [query, setQuery] = useState({ search: '', page: 0, pageSize: 50 });
  const [result, setResult] = useState(null); // kept on screen while the next page loads
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(!!fetchRows);
  // Column widths the user set, px by column name; kept while paging.
  const [widths, setWidths] = useState({});
  const resizeColumn = useCallback((name, width) => setWidths((w) => {
    const next = { ...w };
    if (width === 'toggle') {
      if (w[name] === COLLAPSED) delete next[name]; else next[name] = COLLAPSED;
    } else next[name] = width;
    return next;
  }), []);

  useEffect(() => {
    const id = setTimeout(() => {
      const search = input.trim();
      setQuery((q) => (q.search === search ? q : { ...q, search, page: 0 }));
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [input]);

  useEffect(() => {
    if (!fetchRows) return undefined;
    const controller = new AbortController();
    setLoading(true);
    fetchRows({ table, ...query }, controller.signal)
      .then((body) => { if (!controller.signal.aborted) { setResult(body); setError(null); } })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [fetchRows, table, query]);

  const goTo = (page) => setQuery((q) => ({ ...q, page }));
  const onKeyDown = (e) => {
    if (e.key !== 'Escape') return;
    // In the search box Escape clears it, then collapses it, then closes.
    if (e.target !== inputRef.current) onClose();
    else if (input) { e.preventDefault(); setInput(''); } else { searchButtonRef.current.focus(); setSearchOpen(false); }
  };
  const toggleSearch = () => {
    if (searchOpen) { setInput(''); setSearchOpen(false); } else { setSearchOpen(true); inputRef.current.focus(); }
  };

  const page = result?.page ?? 0;
  const pageSize = result?.pageSize ?? query.pageSize;
  const lastPage = result ? Math.max(0, Math.ceil(result.total / pageSize) - 1) : 0;
  const total = result && `${fmt(result.total)}${result.totalCapped ? '+' : ''}`;
  const first = page * pageSize + 1;
  const busy = loading || !!error || !result;

  const search = fetchRows && (
    <div className={`data-search${searchOpen ? ' open' : ''}`} role="search">
      <input
        ref={inputRef}
        type="search"
        className="ui-input"
        tabIndex={searchOpen ? 0 : -1}
        onFocus={() => setSearchOpen(true)}
        onBlur={() => { if (!input) setSearchOpen(false); }}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Search all columns…"
        aria-label={`Search records of ${table}`}
        spellCheck={false}
      />
      <IconButton
        ref={searchButtonRef}
        label={searchOpen ? 'Close search' : 'Search records'}
        title={searchOpen ? 'Clear and close the search' : 'Search all columns'}
        icon="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.5 4.5"
        active={searchOpen}
        aria-expanded={searchOpen}
        onMouseDown={(e) => e.preventDefault()} // keep focus: a blur would collapse the box before the click
        onClick={toggleSearch}
      />
    </div>
  );

  const pagination = fetchRows && (
    <>
      <label className="data-page-size">
        Rows per page
        <select className="ui-input" value={query.pageSize} onChange={(e) => setQuery((q) => ({ ...q, pageSize: Number(e.target.value), page: 0 }))}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <span className="data-range" aria-live="polite">
        {result?.rows.length && !error ? `${fmt(first)}–${fmt(first + result.rows.length - 1)} of ${total}` : ''}
      </span>
      <div className="data-pager" role="group" aria-label="Pages">
        <IconButton label="First page" icon="M18 6l-6 6 6 6M7 6v12" disabled={busy || page === 0} onClick={() => goTo(0)} />
        <IconButton label="Previous page" icon="M15 6l-6 6 6 6" disabled={busy || page === 0} onClick={() => goTo(page - 1)} />
        <span>Page {fmt(page + 1)}{result && !result.totalCapped ? ` of ${fmt(lastPage + 1)}` : ''}</span>
        <IconButton label="Next page" icon="M9 6l6 6-6 6" disabled={busy || !result.hasMore} onClick={() => goTo(page + 1)} />
        <IconButton label="Last page" icon="M6 6l6 6-6 6M17 6v12" disabled={busy || result.totalCapped || page >= lastPage} onClick={() => goTo(lastPage)} />
      </div>
    </>
  );

  return (
    <View
      title={table ?? 'Records'}
      subtitle={result && !error && `${total}${query.search ? ' matching' : ''} record${result.total === 1 ? '' : 's'}`}
      actions={search}
      footer={pagination}
      onClose={onClose}
      closeLabel="Close records"
      aria-label={table ? `Records of ${table}` : 'Records'}
      onKeyDown={onKeyDown}
    >
      {/* The key starts each page scrolled to the top. */}
      <ViewBody key={`${page}:${pageSize}`} className={`data-body${loading && result ? ' loading' : ''}`} tabIndex={0} role="region" aria-label="Rows" aria-busy={loading}>
        {!fetchRows && (
          <ViewMessage>
            {fetcher ? 'Click a table in the diagram to see its records.'
              : snapshot ? 'Migration snapshots have no records. Go back to the live schema to see them.'
                : 'This diagram isn’t connected to a database. Pick a database below to see its records.'}
          </ViewMessage>
        )}
        {error && (
          <ViewMessage role="alert">
            <span className="connection-status error">Could not load records: {error}</span>
            <Button variant="link" onClick={() => setQuery((q) => ({ ...q }))}>Try again</Button>
          </ViewMessage>
        )}
        {!error && loading && !result && <ViewMessage><div className="loading-spinner" aria-hidden="true" />Loading records…</ViewMessage>}
        {!error && result && <Grid result={result} widths={widths} onResize={resizeColumn} />}
        {!error && result?.rows.length === 0 && (
          <ViewMessage>{query.search ? `No records match “${query.search}”.` : page > 0 ? 'No more records.' : 'This table is empty.'}</ViewMessage>
        )}
      </ViewBody>
    </View>
  );
}

export default memo(DataPanel);
