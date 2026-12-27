import { useEffect, useMemo, useRef, useState } from 'react';
import { useHighlight, setHoveredRow, rowKey } from './highlightStore.js';

/* Side panel listing the schema's tables as expandable lists; each table
   expands to its fields. Clicking a table name or an FK target jumps to it
   on the diagram. */
export default function TableListPanel({ tables, focus, onGoToTable, onClose }) {
  const [open, setOpen] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const listRef = useRef(null);
  const hoveredRow = useHighlight((s) => s.hoveredRow);

  // A table clicked on the diagram: expand it and scroll it into view.
  useEffect(() => {
    if (!focus) return;
    setQuery('');
    setOpen((s) => new Set(s).add(focus.name));
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(`[data-table="${CSS.escape(focus.name)}"]`);
      el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }, [focus]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...tables].sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return sorted;
    return sorted.filter((t) => t.name.toLowerCase().includes(q) || t.columns.some((c) => c.name.toLowerCase().includes(q)));
  }, [tables, query]);

  const toggle = (name) => setOpen((s) => {
    const next = new Set(s);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  return (
    <aside id="table-list-panel" aria-label="Tables">
      <div className="migration-panel-header">
        <div>
          <h2 className="migration-panel-title">Tables</h2>
          <div className="migration-panel-sub">{filtered.length} of {tables.length}</div>
        </div>
        <div className="migration-panel-tools">
          <button type="button" className="tl-tool" onClick={() => setOpen(new Set(filtered.map((t) => t.name)))}>Expand all</button>
          <button type="button" className="tl-tool" onClick={() => setOpen(new Set())}>Collapse</button>
          <button type="button" className="tl-tool" aria-label="Close tables list" onClick={onClose}>✕</button>
        </div>
      </div>
      <input
        className="tl-search"
        type="search"
        placeholder="Filter tables or fields…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="tl-list" ref={listRef}>
        {filtered.map((t) => {
          const expanded = open.has(t.name) || (!!query.trim() && !t.name.toLowerCase().includes(query.trim().toLowerCase()));
          return (
            <li key={t.name} className={`tl-table${focus?.name === t.name ? ' focused' : ''}`} data-table={t.name}>
              <div className="tl-table-row">
                <button type="button" className="tl-caret" aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${t.name}`} onClick={() => toggle(t.name)}>
                  <span className="tl-caret-icon" aria-hidden="true">▸</span>
                </button>
                <button type="button" className="tl-name" onClick={() => toggle(t.name)} onDoubleClick={() => onGoToTable(t.name)} title="Click to expand · double-click to show on diagram">
                  {t.name}
                </button>
                <span className="tl-count">{t.columns.length}</span>
              </div>
              {expanded && (
                <ul className="tl-fields">
                  {t.columns.map((c) => (
                    <li
                      key={c.name}
                      className={`tl-field${hoveredRow === rowKey(t.name, c.name) ? ' linked-hover' : ''}`}
                      onMouseEnter={() => setHoveredRow(t.name, c.name)}
                      onMouseLeave={() => setHoveredRow(null)}
                    >
                      <span className="tl-badge">{c.pk ? <b className="tl-pk">PK</b> : null}{c.fk ? <b className="tl-fk">FK</b> : null}</span>
                      <span className="tl-field-name">{c.name}</span>
                      <span className="tl-type">{c.type}</span>
                      {c.ref && (
                        <button type="button" className="tl-ref" onClick={() => onGoToTable(c.ref.table, c.ref.column)} title="Show referenced table">
                          → {c.ref.table}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
