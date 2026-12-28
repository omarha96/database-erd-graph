/**
 * lib/rows.js
 * ------------------------------------------------------------------
 * Reads one page of a table's records for the data panel, optionally
 * filtered by a search term matched against every column or by exact
 * column values, and sorted by any column. Also tells which foreign
 * keys of each row lead to exactly one record.
 *
 * Table and column names are looked up in the Postgres catalog and
 * quoted, never taken from the request. Queries run in a read-only
 * transaction with a time limit.
 * ------------------------------------------------------------------
 */
const { sanitizeIdentifier } = require('./schema');

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const MAX_PAGE = 10_000_000;
// Counting stops here, so opening a huge table stays fast.
const COUNT_LIMIT = 100_000;
const MAX_CELL_CHARS = 500;
const TIMEOUT_MS = 15_000;

const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

const TABLES_QUERY = `
  select c.oid, c.relname as name
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = $1 and c.relkind in ('r', 'p')
  order by c.relname;
`;

// pk_position is the column's place in the primary key, null if not in it.
const COLUMNS_QUERY = `
  select a.attname as name,
         pg_catalog.format_type(a.atttypid, a.atttypmod) as type,
         array_position(i.indkey::int2[], a.attnum) as pk_position,
         a.attnotnull as not_null
  from pg_catalog.pg_attribute a
  left join pg_catalog.pg_index i on i.indrelid = a.attrelid and i.indisprimary
  where a.attrelid = $1 and a.attnum > 0 and not a.attisdropped
  order by a.attnum;
`;

// Foreign keys to readable tables of the same schema. Single-column ones
// come first, so a column that is also part of a composite key links to
// its own target.
const FOREIGN_KEYS_QUERY = `
  select t.relname as table,
         (select array_agg(a.attname::text order by k.n)
          from unnest(con.conkey) with ordinality k(attnum, n)
          join pg_catalog.pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as columns,
         (select array_agg(a.attname::text order by k.n)
          from unnest(con.confkey) with ordinality k(attnum, n)
          join pg_catalog.pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) as target_columns
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class s on s.oid = con.conrelid
  join pg_catalog.pg_class t on t.oid = con.confrelid
  where con.contype = 'f' and con.conrelid = $1 and t.relnamespace = s.relnamespace
    and has_table_privilege(t.oid, 'select')
  order by cardinality(con.conkey), con.oid;
`;

// Types Postgres can't order; these sort by their text.
const UNORDERED = /^(json|xml|point|line|lseg|box|path|polygon|circle|xid|cid)(\[\])?$/;

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/* The page and count queries for a table. Values are cast to text in
   Postgres, so they read as in psql and long ones are cut before they
   are sent. */
function buildRowsQuery({ schema, table, columns, foreignKeys = [], search, match, sort, page, pageSize }) {
  const from = `${quoteIdent(schema)}.${quoteIdent(table)} t`;
  const ref = (c) => `t.${quoteIdent(c.name)}`;
  const cells = columns.map((c) => (c.type === 'bytea'
    ? `'[' || octet_length(${ref(c)}) || ' bytes]'`
    : `left(${ref(c)}::text, ${MAX_CELL_CHARS + 1})`));

  // Per foreign key: does it lead to exactly one record? Values the page
  // doesn't carry in full can't be followed.
  const links = foreignKeys.map((fk) => {
    const own = fk.columns.map((name) => columns.find((c) => c.name === name));
    if (own.some((c) => c.type === 'bytea')) return 'false';
    const joined = fk.target_columns.map((name, i) => `f.${quoteIdent(name)} = ${ref(own[i])}`).join(' and ');
    const whole = own.map((c) => `coalesce(length(${ref(c)}::text), 0) <= ${MAX_CELL_CHARS}`).join(' and ');
    return `${whole} and (select count(*) from (select 1 from ${quoteIdent(schema)}.${quoteIdent(fk.table)} f where ${joined} limit 2) m) = 1`;
  });

  const params = [];
  const conditions = [];
  for (const [name, value] of Object.entries(match || {})) {
    const column = columns.find((c) => c.name === name);
    if (!column) throw new Error(`Column "${name}" not found in table "${table}".`);
    params.push(String(value));
    conditions.push(`${ref(column)} = $${params.length}`);
  }
  if (search) {
    const matches = columns.filter((c) => c.type !== 'bytea').map((c) => `${ref(c)}::text ilike $${params.length + 1}`);
    if (matches.length) params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
    conditions.push(`(${matches.join(' or ') || 'false'})`);
  }
  const where = conditions.length ? `where ${conditions.join(' and ')}` : '';

  // Pages need a stable order: the primary key, or the physical row order.
  const pk = columns.filter((c) => c.pk_position !== null).sort((a, b) => a.pk_position - b.pk_position);
  const order = pk.length ? pk.map(ref) : ['t.tableoid', 't.ctid'];
  if (sort) {
    const column = columns.find((c) => c.name === sort.column);
    if (!column) throw new Error(`Column "${sort.column}" not found in table "${table}".`);
    const key = UNORDERED.test(column.type) ? `${ref(column)}::text` : ref(column);
    // NULLs always last; not spelled out where there are none, so an index still helps.
    order.unshift(`${key} ${sort.desc ? 'desc' : 'asc'}${column.not_null ? '' : ' nulls last'}`);
  }

  return {
    params,
    // One extra row tells whether there is a next page.
    rows: `select ${[...cells, ...links].join(', ')} from ${from} ${where} order by ${order.join(', ')} limit ${pageSize + 1} offset ${page * pageSize}`,
    count: `select count(*)::int as total from (select 1 from ${from} ${where} limit ${COUNT_LIMIT + 1}) s`,
  };
}

/**
 * @param {import('pg').Pool} pool
 * @param {{ schema: string, table: string, search?: string, match?: Object<string,string>, sort?: { column: string, desc?: boolean }, page?: number, pageSize?: number }} options
 */
async function fetchRows(pool, { schema, table, ...options }) {
  const page = clampInt(options.page, 0, 0, MAX_PAGE);
  const pageSize = clampInt(options.pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
  const search = String(options.search ?? '').replace(/\0/g, '').trim();

  const client = await pool.connect();
  let failed;
  try {
    await client.query('begin read only');
    await client.query(`set local statement_timeout = ${TIMEOUT_MS}`);

    // The diagram uses sanitized names; map back to the real table.
    const tables = (await client.query(TABLES_QUERY, [schema])).rows;
    const found = tables.find((t) => t.name === table) || tables.find((t) => sanitizeIdentifier(t.name) === table);
    if (!found) throw new Error(`Table "${table}" not found in schema "${schema}".`);

    const columns = (await client.query(COLUMNS_QUERY, [found.oid])).rows;
    const foreignKeys = (await client.query(FOREIGN_KEYS_QUERY, [found.oid])).rows;
    const query = buildRowsQuery({
      schema, table: found.name, columns, foreignKeys, search, match: options.match, sort: options.sort, page, pageSize,
    });
    const { rows } = await client.query({ text: query.rows, values: query.params, rowMode: 'array' });
    const { total } = (await client.query(query.count, query.params)).rows[0];

    const shown = rows.slice(0, pageSize);
    return {
      columns: columns.map((c) => ({ name: c.name, type: c.type, pk: c.pk_position !== null })),
      rows: shown.map((row) => row.slice(0, columns.length).map((v) => (
        v !== null && v.length > MAX_CELL_CHARS ? `${v.slice(0, MAX_CELL_CHARS)}…` : v))),
      // `columns` are indexes into a row; links[row][key] is true for a single match.
      foreignKeys: foreignKeys.map((fk) => ({
        table: sanitizeIdentifier(fk.table),
        columns: fk.columns.map((name) => columns.findIndex((c) => c.name === name)),
        targetColumns: fk.target_columns,
      })),
      links: shown.map((row) => row.slice(columns.length)),
      page,
      pageSize,
      hasMore: rows.length > pageSize,
      total: Math.min(total, COUNT_LIMIT),
      totalCapped: total > COUNT_LIMIT,
    };
  } catch (err) {
    failed = err;
    if (err.code === '57014') throw new Error(`The query took longer than ${TIMEOUT_MS / 1000} seconds and was stopped.`);
    throw err;
  } finally {
    // Always end the transaction; a client that can't is discarded.
    await client.query('rollback').then(() => client.release(), () => client.release(failed || true));
  }
}

module.exports = { buildRowsQuery, fetchRows };
