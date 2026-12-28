import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Button, Icon, IconButton, View, ViewBody, ViewMessage } from './ui/index.js';

const PAGE_SIZES = [25, 50, 100, 200];
const SEARCH_DELAY_MS = 300;
const NUMERIC = /^(smallint|integer|bigint|numeric|real|double precision|money)/;
const fmt = (n) => n.toLocaleString();

const COLLAPSED = 44; // px: a collapsed column shows only an ellipsis
const MIN_WIDTH = 36;
const MAX_WIDTH = 1200;
const NO_WIDTHS = {};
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

/* The record a cell's foreign key leads to, or null unless it is exactly one. */
function linkedRecord({ foreignKeys, links, rows }, i, j) {
  const k = foreignKeys.findIndex((fk, n) => links[i][n] && fk.columns.includes(j));
  if (k < 0) return null;
  const { table, columns, targetColumns } = foreignKeys[k];
  return { table, match: Object.fromEntries(targetColumns.map((name, n) => [name, rows[i][columns[n]]])) };
}
const describeMatch = (match) => Object.entries(match).map(([name, value]) => `${name} = ${value}`).join(', ');

function LinkCell({ value, record, onFollow }) {
  return (
    <button type="button" className="cell-link" title={`Show the ${record.table} record with ${describeMatch(record.match)}`} onClick={() => onFollow(record.table, record.match)}>
      {value}
    </button>
  );
}

/* A row's primary key as { column: value }, or null when it can't be told
   in full: no key, or a value the page only carries shortened. */
function recordKey({ columns, rows }, i) {
  const key = columns.flatMap((c, j) => (c.pk ? [[c.name, rows[i][j], c.type]] : []));
  if (!key.length || key.some(([, value, type]) => type === 'bytea' || value.length > 500)) return null;
  return Object.fromEntries(key);
}

function RowNumber({ number, table, match, onShare }) {
  if (!match) return fmt(number);
  return (
    <button
      type="button"
      className="row-share"
      title={`Share the record with ${describeMatch(match)}`}
      aria-label={`Share record ${number}`}
      onClick={(e) => onShare(e.currentTarget.getBoundingClientRect(), { table, match })}
    >
      <span>{fmt(number)}</span>
      <Icon d="M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7l1.6-1.6" />
    </button>
  );
}

const startQuery = (initial, pageSize = 50) => ({ search: '', match: undefined, sort: null, page: 0, pageSize, ...initial });

/* Memoized so typing in the search box doesn't re-render every cell. */
const Grid = memo(function Grid({ result, widths, onResize, sort, onSort, onFollow, onShare }) {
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
              aria-sort={sort?.column === c.name ? (sort.desc ? 'descending' : 'ascending') : undefined}
            >
              <button type="button" className="col-sort" title={`Sort by ${c.name}`} onClick={() => onSort(c.name)}>
                {c.name}
                {sort?.column === c.name && <span className="sort-arrow" aria-hidden="true">{sort.desc ? '↓' : '↑'}</span>}
                {c.pk && <span className="key pk">PK</span>}
                <span className="erd-col-type">{c.type}</span>
              </button>
              <ResizeHandle name={c.name} onResize={onResize} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            <td className="row-number">
              <RowNumber number={page * pageSize + i + 1} table={result.table} match={recordKey(result, i)} onShare={onShare} />
            </td>
            {row.map((value, j) => {
              const record = linkedRecord(result, i, j);
              return (
              <td
                key={columns[j].name}
                className={value === null ? 'null' : NUMERIC.test(columns[j].type) ? 'numeric' : undefined}
                style={styles[j]}
                title={value ?? undefined}
              >
                {record ? <LinkCell value={value} record={record} onFollow={onFollow} /> : value ?? 'NULL'}
              </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
});

/* Records of the selected table, one page at a time. `fetchRows` is null
   when the diagram isn't backed by a live database. `initial` is
   what to start with, any of { search, match: { column: value }, sort, page,
   pageSize }; `queryRef` always holds the current one. `view` names what is
   shown: when it changes, search, sort and page reset, while the previous
   rows stay on screen, dimmed, until the new ones are there. */
function DataPanel({ view, table, initial, queryRef, onFollow, onShareRecord, fetchRows: fetcher, snapshot, onClose }) {
  const fetchRows = table ? fetcher : null;
  const [input, setInput] = useState(initial?.search ?? '');
  const [searchOpen, setSearchOpen] = useState(!!initial?.search);
  const inputRef = useRef(null);
  const searchButtonRef = useRef(null);
  const [query, setQuery] = useState(() => startQuery(initial));
  useEffect(() => { queryRef.current = query; }, [queryRef, query]);
  const [result, setResult] = useState(null); // kept on screen while the next page loads
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(!!fetchRows);
  const [currentView, setCurrentView] = useState(view);
  if (view !== currentView) {
    setCurrentView(view);
    setInput(initial?.search ?? '');
    setSearchOpen(!!initial?.search);
    setQuery((q) => startQuery(initial, q.pageSize));
    setError(null);
    setLoading(!!fetchRows);
    if (!fetchRows) setResult(null);
  }
  // Column widths the user set, px by table and column name.
  const [allWidths, setWidths] = useState({});
  const gridTable = result?.table;
  const widths = allWidths[gridTable] ?? NO_WIDTHS;
  const resizeColumn = useCallback((name, width) => setWidths((all) => {
    const next = { ...all[gridTable] };
    if (width === 'toggle') {
      if (next[name] === COLLAPSED) delete next[name]; else next[name] = COLLAPSED;
    } else next[name] = width;
    return { ...all, [gridTable]: next };
  }), [gridTable]);

  const sortBy = useCallback((column) => setQuery((q) => (
    { ...q, sort: { column, desc: q.sort?.column === column && !q.sort.desc }, page: 0 })), []);

  // Once the clicked link is replaced, keep the keyboard in the panel.
  const bodyRef = useRef(null);
  useEffect(() => {
    if (initial?.match && document.activeElement === document.body) bodyRef.current.focus({ preventScroll: true });
  }, [result?.view]); // eslint-disable-line react-hooks/exhaustive-deps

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
      .then((body) => { if (!controller.signal.aborted) { setResult({ ...body, view, table, sort: query.sort }); setError(null); } })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [fetchRows, view, table, query]);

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

  const current = result?.view === view ? result : null; // null while another table's rows are still shown
  const page = current?.page ?? 0;
  const pageSize = current?.pageSize ?? query.pageSize;
  const lastPage = current ? Math.max(0, Math.ceil(current.total / pageSize) - 1) : 0;
  const total = current && `${fmt(current.total)}${current.totalCapped ? '+' : ''}`;
  const first = page * pageSize + 1;
  const busy = loading || !!error || !current;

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
        {current?.rows.length && !error ? `${fmt(first)}–${fmt(first + current.rows.length - 1)} of ${total}` : ''}
      </span>
      <div className="data-pager" role="group" aria-label="Pages">
        <IconButton label="First page" icon="M18 6l-6 6 6 6M7 6v12" disabled={busy || page === 0} onClick={() => goTo(0)} />
        <IconButton label="Previous page" icon="M15 6l-6 6 6 6" disabled={busy || page === 0} onClick={() => goTo(page - 1)} />
        <span>Page {fmt(page + 1)}{current && !current.totalCapped ? ` of ${fmt(lastPage + 1)}` : ''}</span>
        <IconButton label="Next page" icon="M9 6l6 6-6 6" disabled={busy || !current.hasMore} onClick={() => goTo(page + 1)} />
        <IconButton label="Last page" icon="M6 6l6 6-6 6M17 6v12" disabled={busy || current.totalCapped || page >= lastPage} onClick={() => goTo(lastPage)} />
      </div>
    </>
  );

  return (
    <View
      title={table ?? 'Records'}
      subtitle={current && !error && `${total}${query.search || query.match ? ' matching' : ''} record${current.total === 1 ? '' : 's'}`}
      actions={(
        <>
          {query.match && (
            <button type="button" className="data-match" title="Show all records" onClick={() => setQuery((q) => ({ ...q, match: undefined, page: 0 }))}>
              <span>{describeMatch(query.match)}</span> ×
            </button>
          )}
          {search}
        </>
      )}
      footer={pagination}
      onClose={onClose}
      closeLabel="Close records"
      aria-label={table ? `Records of ${table}` : 'Records'}
      onKeyDown={onKeyDown}
    >
      {/* The key starts each table and page scrolled to the top. */}
      <ViewBody ref={bodyRef} key={result ? `${result.view}:${result.page}:${result.pageSize}` : 'empty'} className={`data-body${loading && result ? ' loading' : ''}`} inert={!!result && !current} tabIndex={0} role="region" aria-label="Rows" aria-busy={loading}>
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
        {!error && result && <Grid result={result} widths={widths} onResize={resizeColumn} sort={result.sort} onSort={sortBy} onFollow={onFollow} onShare={onShareRecord} />}
        {!error && current?.rows.length === 0 && (
          <ViewMessage>{query.search ? `No records match “${query.search}”.` : query.match ? 'This record no longer exists.' : page > 0 ? 'No more records.' : 'This table is empty.'}</ViewMessage>
        )}
      </ViewBody>
    </View>
  );
}

export default memo(DataPanel);
