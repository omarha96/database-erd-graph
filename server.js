/**
 * server.js
 * ------------------------------------------------------------------
 * Static file server for the built ERD viewer (serves ./dist, produced
 * by `npm run build`), plus JSON API routes:
 *
 *   GET|POST /api/schema
 *     Introspects a Postgres database and returns
 *     { tables, relationships, diagram, fkTargets, ... } —
 *     see lib/schema.js.
 *
 *   GET|POST /api/databases
 *     Lists the databases the Postgres user can connect to.
 *
 *   POST /api/rows
 *     One page of a table's records, optionally filtered by a search
 *     term — see lib/rows.js.
 *
 *   GET /api/logs?after=<id>     POST /api/logs/clear
 *     The debug log: SQL queries, API requests and audit events, newest
 *     last — see lib/log.js.
 *
 *   GET /api/connection
 *     The .env connection defaults (never the password) used to prefill
 *     the Databases panel.
 *
 * POST bodies are { connection: { server, user, password, ssl,
 * database }, database, schema } (plus { table, search, match, sort, page,
 * pageSize } for /api/rows); blank fields fall back to .env (lib/connection.js).
 * GET requests use .env only, with ?database= / ?schema=.
 *
 * The desktop app (desktop/src-tauri) bundles this server as a standalone
 * binary and starts it on a private localhost port (PORT=0, HOST=127.0.0.1).
 *
 * During development `npm run dev` runs Vite with hot reload and proxies
 * /api to this server.
 *
 * All of the introspection logic lives in lib/schema.js so it can be
 * unit tested without a live database.
 * ------------------------------------------------------------------
 */
require('dotenv').config();
const log = require('./lib/log'); // first: it wraps pg's queries and the console

const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { fetchSchema } = require('./lib/schema');
const { fetchRows } = require('./lib/rows');
const crypto = require('crypto');
const { publicDefaults, resolveConnection, poolFor, formatServer } = require('./lib/connection');
const { generateMigrationHistory, compareMigrations } = require('./lib/migrations');

const PORT = process.env.PORT || 4440;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = process.env.ERD_PUBLIC_DIR || path.join(__dirname, 'dist');

const DATABASES_QUERY = `
  select datname
  from pg_database
  where datistemplate = false and datallowconn = true
  order by datname;
`;

async function listDatabases(db) {
  const res = await db.query(DATABASES_QUERY);
  return res.rows.map((row) => row.datname);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/* CORS: cross-origin API calls are refused unless the origin is listed in
   CORS_ORIGINS=a,b. Allowing any origin would let any website you visit
   read your schemas through this server. */
const CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
);

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin || !CORS_ORIGINS.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

const MAX_BODY_BYTES = 64 * 1024;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { reject(new Error('Request body too large.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('Invalid JSON body.')); }
    });
    req.on('error', reject);
  });
}

/* Request parameters: POST bodies carry { connection, database, schema };
   GET falls back to .env with ?database= / ?schema= query params. */
async function requestParams(req, query, res) {
  const body = req.method === 'POST' ? await readJsonBody(req) : {};
  const params = {
    body,
    conn: resolveConnection(body.connection || {}),
    database: body.database || query.get('database') || undefined,
    schema: body.schema || query.get('schema') || process.env.PGSCHEMA || 'public',
  };
  if (res) describeRequest(res, params.conn, params.database || params.conn.database, { schema: params.schema, table: body.table });
  return params;
}

/* What the log shows about a request: never the password. */
function describeRequest(res, conn, database, extra = {}) {
  res.logSummary = { server: formatServer(conn), user: conn.user, database, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v)) };
}

async function handleSchemaRequest(req, res, query) {
  try {
    const { conn, database, schema } = await requestParams(req, query, res);
    sendJson(res, 200, await fetchSchema(poolFor(conn, database), schema));
  } catch (err) {
    console.error('/api/schema failed:', err.message);
    sendJson(res, 502, { error: 'Could not read schema from Postgres.', detail: err.message });
  }
}

async function handleRowsRequest(req, res, query) {
  try {
    const { body, conn, database, schema } = await requestParams(req, query, res);
    const { table, search, match, sort, page, pageSize } = body;
    sendJson(res, 200, await fetchRows(poolFor(conn, database), { schema, table, search, match, sort, page, pageSize }));
  } catch (err) {
    console.error('/api/rows failed:', err.message);
    sendJson(res, 502, { error: 'Could not read records from Postgres.', detail: err.message });
  }
}

async function handleDatabasesRequest(req, res, query) {
  try {
    const { conn } = await requestParams(req, query, res);
    const databases = await listDatabases(poolFor(conn));
    log.audit(`Connected to ${conn.user}@${formatServer(conn)} (${databases.length} databases)`);
    sendJson(res, 200, { databases, server: formatServer(conn), user: conn.user });
  } catch (err) {
    console.error('/api/databases failed:', err.message);
    sendJson(res, 502, { error: 'Could not list databases from Postgres.', detail: err.message, code: err.code });
  }
}

/* POST { connection, database, schema, migrationDir, table? }: replays the
   migrations into a temporary database and returns the history JSON. The
   directory is read on this server, so it falls back to MIGRATIONS_DIR. */
/* Generated histories are cached per (connection, database, schema, folder,
   table) so comparisons don't replay every migration again. POST
   /api/migrations always regenerates; /api/migrations/diff reuses. */
const migrationCache = new Map();
const MAX_CACHED_HISTORIES = 4;

async function migrationHistoryFor(body, { fresh = false } = {}) {
  const conn = resolveConnection(body.connection || {});
  const opts = {
    conn,
    database: body.database || undefined,
    schema: body.schema || process.env.PGSCHEMA || 'public',
    migrationDir: body.migrationDir || process.env.MIGRATIONS_DIR,
    table: body.table || undefined,
    log: (msg) => { console.log(`/api/migrations: ${msg}`); log.audit(msg, { source: 'migrations' }); },
  };
  const key = JSON.stringify([
    conn.host, conn.port, conn.user, crypto.createHash('sha256').update(conn.password || '').digest('hex'),
    opts.database || conn.database, opts.schema, opts.migrationDir, opts.table,
  ]);
  if (!fresh && migrationCache.has(key)) return migrationCache.get(key);
  const history = await generateMigrationHistory(opts);
  migrationCache.delete(key);
  migrationCache.set(key, history);
  if (migrationCache.size > MAX_CACHED_HISTORIES) migrationCache.delete(migrationCache.keys().next().value);
  return history;
}

async function handleMigrationsRequest(req, res) {
  try {
    const body = await readJsonBody(req);
    describeRequest(res, resolveConnection(body.connection || {}), body.database);
    sendJson(res, 200, await migrationHistoryFor(body, { fresh: true }));
  } catch (err) {
    console.error('/api/migrations failed:', err.message);
    sendJson(res, 502, { error: 'Could not generate migration history.', detail: err.message });
  }
}

/* Same body plus optional { from, to } (migration id or name; default: the
   latest migration against the one before it). ?format=text returns the
   git-style diff as plain text, for scripts and CI logs. */
async function handleMigrationDiffRequest(req, res, query) {
  try {
    const body = await readJsonBody(req);
    describeRequest(res, resolveConnection(body.connection || {}), body.database);
    const result = compareMigrations(await migrationHistoryFor(body), body);
    if (query.get('format') === 'text') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(result.text);
    } else {
      sendJson(res, 200, result);
    }
  } catch (err) {
    console.error('/api/migrations/diff failed:', err.message);
    sendJson(res, 502, { error: 'Could not compare migrations.', detail: err.message });
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function handleLogs(req, res, query) {
  if (req.method === 'POST') { log.clear(); sendJson(res, 200, { ok: true }); return; }
  sendJson(res, 200, { entries: log.list(Number(query.get('after')) || 0) });
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  // The log's own polling is not logged.
  if (url.startsWith('/api/') && !url.startsWith('/api/logs')) log.trackRequest(req, res, route);
  else route(req, res);
});

function route(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let urlPath = decodeURIComponent(requestUrl.pathname);

  if (urlPath.startsWith('/api/')) {
    const allowed = applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(allowed ? 204 : 403);
      res.end();
      return;
    }
  }

  const isRead = req.method === 'GET' || req.method === 'POST';
  if (isRead && urlPath === '/api/schema') {
    handleSchemaRequest(req, res, requestUrl.searchParams);
    return;
  }

  if (isRead && urlPath === '/api/databases') {
    handleDatabasesRequest(req, res, requestUrl.searchParams);
    return;
  }

  if (req.method === 'POST' && urlPath === '/api/rows') {
    handleRowsRequest(req, res, requestUrl.searchParams);
    return;
  }

  if (req.method === 'POST' && urlPath === '/api/migrations/diff') {
    handleMigrationDiffRequest(req, res, requestUrl.searchParams);
    return;
  }

  if (req.method === 'POST' && urlPath === '/api/migrations') {
    handleMigrationsRequest(req, res);
    return;
  }

  if (urlPath === '/api/logs' || (req.method === 'POST' && urlPath === '/api/logs/clear')) {
    handleLogs(req, res, requestUrl.searchParams);
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/connection') {
    sendJson(res, 200, publicDefaults());
    return;
  }

  if (urlPath === '/') urlPath = '/index.html';

  const filePath = path.join(PUBLIC_DIR, urlPath);

  // Prevent path traversal outside of PUBLIC_DIR.
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT' && urlPath === '/index.html') {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('Viewer not built yet. Run `npm run build` (or `npm run dev` for development).');
      } else if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404 Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('500 Internal Server Error');
      }
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

/* The desktop launcher sets this and keeps our stdin open: when the app
   exits for any reason, crashes included, stdin closes and the server stops
   with it, so no server is left running in the background. */
if (process.env.ERD_EXIT_WITH_PARENT) {
  process.stdin.on('end', () => { log.audit('Desktop app closed: stopping'); process.exit(0); });
  process.stdin.on('error', () => process.exit(0));
  process.stdin.resume();
}

server.on('error', (err) => {
  console.error(`Could not start the server: ${err.message}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const { port } = server.address();
  const lanIp = Object.values(os.networkInterfaces())
    .flat()
    .find((i) => i.family === 'IPv4' && !i.internal)?.address;
  log.audit(`Server started on port ${port}`);
  console.log(`ERD viewer running at http://localhost:${port}${lanIp && HOST !== '127.0.0.1' ? ` (LAN: http://${lanIp}:${port})` : ''}`);
});
