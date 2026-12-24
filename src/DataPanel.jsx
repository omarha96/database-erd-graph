import { memo, useEffect, useRef, useState } from 'react';

const PAGE_SIZES = [25, 50, 100, 200];
const SEARCH_DELAY_MS = 300;
const NUMERIC = /^(smallint|integer|bigint|numeric|real|double precision|money)/;
const fmt = (n) => n.toLocaleString();

const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;

/* Memoized so typing in the search box doesn't re-render every cell. */
const Grid = memo(function Grid({ result }) {
  const { columns, rows, page, pageSize } = result;
  return (
    <table className="data-grid">
      <thead>
        <tr>
          <th className="row-number" scope="col"><span className="sr-only">Row</span></th>
          {columns.map((c) => (
            <th key={c.name} scope="col" className={NUMERIC.test(c.type) ? 'numeric' : undefined}>
              {c.name}
              {c.pk && <span className="key pk">PK</span>}
              <span className="erd-col-type">{c.type}</span>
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

  return (
    <section id="data-panel" aria-label={table ? `Records of ${table}` : 'Records'} onKeyDown={onKeyDown}>
      <div className="data-header">
        <h2 title={table ?? undefined}>{table ?? 'Records'}</h2>
        {result && !error && <span className="data-count">{total}{query.search ? ' matching' : ''} record{result.total === 1 ? '' : 's'}</span>}
        {fetchRows && (
          <div className={`data-search${searchOpen ? ' open' : ''}`} role="search">
            <input
              ref={inputRef}
              type="search"
              tabIndex={searchOpen ? 0 : -1}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => { if (!input) setSearchOpen(false); }}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search all columns…"
              aria-label={`Search records of ${table}`}
              spellCheck={false}
            />
            <button
              ref={searchButtonRef}
              type="button"
              className={`data-btn${searchOpen ? ' active' : ''}`}
              aria-label={searchOpen ? 'Close search' : 'Search records'}
              aria-expanded={searchOpen}
              title={searchOpen ? 'Clear and close the search' : 'Search all columns'}
              onMouseDown={(e) => e.preventDefault()} // keep focus: a blur would collapse the box before the click
              onClick={toggleSearch}
            >
              <Icon d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.5 4.5" />
            </button>
          </div>
        )}
        <button type="button" className="data-btn" aria-label="Close panel" title="Hide records" onClick={onClose}><Icon d="M6 6l12 12M18 6L6 18" /></button>
      </div>

      <div className={`data-scroll${loading && result ? ' loading' : ''}`} tabIndex={0} role="region" aria-label="Records" aria-busy={loading} key={`${page}:${pageSize}`}>
        {!fetchRows && (
          <div className="data-message">
            {fetcher ? 'Click a table in the diagram to see its records.' : snapshot ? 'Migration snapshots have no records. Go back to the live schema to see them.' : 'This diagram isn’t connected to a database. Pick a database below to see its records.'}
          </div>
        )}
        {error && (
          <div className="data-message" role="alert">
            <span className="connection-status error">Could not load records: {error}</span>
            <button type="button" className="link-btn" onClick={() => setQuery((q) => ({ ...q }))}>Try again</button>
          </div>
        )}
        {!error && loading && !result && <div className="data-message"><div className="loading-spinner" aria-hidden="true" />Loading records…</div>}
        {!error && result && <Grid result={result} />}
        {!error && result?.rows.length === 0 && (
          <div className="data-message">{query.search ? `No records match “${query.search}”.` : page > 0 ? 'No more records.' : 'This table is empty.'}</div>
        )}
      </div>

      {fetchRows && (
        <div className="data-footer">
          <label>
            Rows per page
            <select value={query.pageSize} onChange={(e) => setQuery((q) => ({ ...q, pageSize: Number(e.target.value), page: 0 }))}>
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <span className="data-range" aria-live="polite">
            {result?.rows.length && !error ? `${fmt(first)}–${fmt(first + result.rows.length - 1)} of ${total}` : ''}
          </span>
          <div className="data-pager" role="group" aria-label="Pages">
            <button type="button" className="data-btn" aria-label="First page" title="First page" disabled={busy || page === 0} onClick={() => goTo(0)}><Icon d="M18 6l-6 6 6 6M7 6v12" /></button>
            <button type="button" className="data-btn" aria-label="Previous page" title="Previous page" disabled={busy || page === 0} onClick={() => goTo(page - 1)}><Icon d="M15 6l-6 6 6 6" /></button>
            <span>Page {fmt(page + 1)}{result && !result.totalCapped ? ` of ${fmt(lastPage + 1)}` : ''}</span>
            <button type="button" className="data-btn" aria-label="Next page" title="Next page" disabled={busy || !result.hasMore} onClick={() => goTo(page + 1)}><Icon d="M9 6l6 6-6 6" /></button>
            <button type="button" className="data-btn" aria-label="Last page" title="Last page" disabled={busy || result.totalCapped || page >= lastPage} onClick={() => goTo(lastPage)}><Icon d="M6 6l6 6-6 6M17 6v12" /></button>
          </div>
        </div>
      )}
    </section>
  );
}

export default memo(DataPanel);
