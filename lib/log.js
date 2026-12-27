/* In-memory debug log for the Logs view: every SQL query the server runs,
   every API request, and audit events (connections, errors, cancellations,
   console output). Kept in a ring buffer; nothing is written to disk.

   Queries are captured by wrapping pg's Client#query, so the code that runs
   them needs no changes. Each API request runs in an AsyncLocalStorage
   context, which tags its queries with the request id; when the browser
   gives up on a request (the user pressed Stop), the queries still running
   for it are cancelled in Postgres with pg_cancel_backend. */
const { AsyncLocalStorage } = require('async_hooks');
const pg = require('pg');

const MAX_ENTRIES = 1000;
const MAX_TEXT = 4000;
const MAX_PARAM = 200;

const entries = [];
let nextId = 1;
const context = new AsyncLocalStorage();
const running = new Map(); // request id -> Set of { client, pid }

const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}… (${text.length - max} more chars)` : text);

function add(entry) {
  const item = { id: nextId++, time: new Date().toISOString(), ...entry, request: entry.request ?? context.getStore()?.id };
  entries.push(item);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  return item;
}

/* level: info | warn | error. */
const audit = (message, details = {}, level = 'info') => add({ kind: 'audit', level, message, ...details });

function list(after = 0) {
  const from = entries.findIndex((e) => e.id > after);
  return from === -1 ? [] : entries.slice(from);
}

function clear() {
  entries.length = 0;
  audit('Log cleared');
}

/* ---------- SQL queries ---------- */
const describeParam = (v) => {
  if (v === null || v === undefined) return String(v);
  const text = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return clip(text, MAX_PARAM);
};

const originalQuery = pg.Client.prototype.query;
pg.Client.prototype.query = function loggedQuery(config, values, callback) {
  // Streams and cursors (objects with submit) are passed through untouched.
  if (config && typeof config.submit === 'function') return originalQuery.call(this, config, values, callback);
  const text = typeof config === 'string' ? config : config?.text;
  const params = Array.isArray(values) ? values : config?.values;
  const store = context.getStore();
  const started = process.hrtime.bigint();
  const ms = () => Number((process.hrtime.bigint() - started) / 1000n) / 1000;
  const base = {
    kind: 'query',
    database: this.database,
    server: `${this.host}:${this.port}`,
    user: this.user,
    sql: clip(String(text || '').trim().replace(/\s+\n/g, '\n'), MAX_TEXT),
    params: params?.length ? params.map(describeParam) : undefined,
    request: store?.id,
  };
  const tracked = store && { client: this };
  if (tracked) {
    if (!running.has(store.id)) running.set(store.id, new Set());
    running.get(store.id).add(tracked);
  }
  const done = (err, result) => {
    if (tracked) running.get(store.id)?.delete(tracked);
    if (err) add({ ...base, level: 'error', ms: ms(), error: err.message, code: err.code });
    else add({ ...base, level: 'info', ms: ms(), rows: Array.isArray(result) ? result.reduce((n, r) => n + (r.rowCount || 0), 0) : result?.rowCount ?? null, command: Array.isArray(result) ? 'MULTI' : result?.command });
  };
  const cb = typeof values === 'function' ? values : callback;
  if (cb) {
    const wrapped = (err, result) => { done(err, result); cb(err, result); };
    return typeof values === 'function' ? originalQuery.call(this, config, wrapped) : originalQuery.call(this, config, values, wrapped);
  }
  const promise = originalQuery.call(this, config, values);
  if (promise && typeof promise.then === 'function') promise.then((r) => done(null, r), (e) => done(e));
  return promise;
};

/* Cancels the queries still running for a request, from a separate
   connection, as psql's Ctrl+C does. */
async function cancelRequest(id) {
  const active = [...(running.get(id) || [])];
  running.delete(id);
  for (const { client } of active) {
    const pid = client.processID;
    if (!pid) continue;
    const canceller = new pg.Client({ ...client.connectionParameters, ssl: client.ssl || client.connectionParameters.ssl });
    try {
      await canceller.connect();
      await originalQuery.call(canceller, 'select pg_cancel_backend($1)', [pid]);
      audit(`Cancelled a running query (backend ${pid})`, { request: id }, 'warn');
    } catch (err) {
      audit(`Could not cancel backend ${pid}: ${err.message}`, { request: id }, 'error');
    } finally {
      canceller.end().catch(() => {});
    }
  }
}

/* ---------- API requests ---------- */
/* Runs handler(req, res) with its queries tagged, logs the request when it
   ends, and cancels its queries if the browser disconnects first. `summary`
   describes the request without secrets. */
function trackRequest(req, res, handler) {
  const id = nextId++;
  const started = Date.now();
  const path = req.url.split('?')[0];
  res.on('close', () => {
    const aborted = !res.writableFinished;
    add({
      kind: 'request', request: id, level: aborted ? 'warn' : res.statusCode >= 400 ? 'error' : 'info',
      method: req.method, path, status: aborted ? null : res.statusCode, ms: Date.now() - started,
      ...(res.logSummary || {}), ...(aborted ? { error: 'Stopped by the browser before it finished' } : {}),
    });
    if (aborted) cancelRequest(id);
    running.delete(id);
  });
  return context.run({ id }, () => handler(req, res));
}

/* ---------- Console ---------- */
/* Server warnings and errors (pool errors, failed routes) also go to the log. */
for (const [method, level] of [['warn', 'warn'], ['error', 'error']]) {
  const original = console[method].bind(console);
  console[method] = (...args) => {
    original(...args);
    audit(args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' '), { source: 'console' }, level);
  };
}

module.exports = { audit, list, clear, trackRequest };
