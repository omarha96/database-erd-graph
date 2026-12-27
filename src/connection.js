/* Client side of the Postgres connection settings (see lib/connection.js).
   A connection is { server: "host:port", user, ssl, database? }. The last
   one used and a list of saved ones are kept in localStorage. Passwords are
   kept in memory until the page reloads and are never stored. */
const STORAGE_KEY = 'erd-connection';
const SERVERS_KEY = 'erd-servers';
const DEFAULT_PORT = '5432';

export const serverKey = (c) => (c ? `${c.user || ''}@${c.server || ''}` : '');

/* ---------- Addresses ---------- */
const URL_START = /^\s*postgres(ql)?:\/\//i;

export function splitServer(server = '') {
  const value = server.trim();
  // An IPv6 address only carries a port when it is in brackets.
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(value) || /^([^:]+):(\d+)$/.exec(value);
  return m ? { host: m[1], port: m[2] || '' } : { host: value, port: '' };
}

export const joinServer = (host, port) => `${host.includes(':') ? `[${host}]` : host}:${port || DEFAULT_PORT}`;

/* The fields given by what was typed or pasted as the host: a postgres://
   URL, host:port, or just a host. Throws if a URL can't be read. */
export function parseAddress(value) {
  if (!URL_START.test(value)) return splitServer(value);
  try {
    const url = new URL(value.trim());
    if (!url.hostname) throw new Error('no host');
    const part = (text) => (text ? decodeURIComponent(text) : undefined);
    const sslmode = url.searchParams.get('sslmode');
    const fields = {
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port,
      user: part(url.username),
      password: part(url.password),
      database: part(url.pathname.slice(1)),
      ssl: sslmode ? sslmode !== 'disable' : undefined,
    };
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  } catch {
    throw new Error('This connection URL can’t be read. Special characters in the password must be percent-encoded, or fill in the fields instead.');
  }
}

/* ---------- Saved connections ---------- */
/* Picks only what may be stored. Older versions could save a whole
   connection URL, password included, as the server. */
function storable({ server = '', user = '', ssl, database }) {
  let fields = {};
  try { fields = parseAddress(String(server)); } catch { /* unreadable URL: dropped below */ }
  return {
    server: fields.host ? joinServer(fields.host, fields.port) : '',
    user: user || fields.user || '',
    ssl: !!(ssl || fields.ssl),
    ...(database || fields.database ? { database: database || fields.database } : {}),
  };
}

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked: not remembered */ }
}

export function readSavedConnection() {
  const saved = read(STORAGE_KEY);
  if (!saved || typeof saved !== 'object') return null;
  const connection = storable(saved);
  return connection.server ? connection : null;
}

export function readSavedServers() {
  const list = read(SERVERS_KEY);
  const byKey = new Map();
  for (const saved of Array.isArray(list) ? list : []) {
    const entry = storable(saved || {});
    if (entry.server && !byKey.has(serverKey(entry))) byKey.set(serverKey(entry), entry);
  }
  return [...byKey.values()];
}

/* Rewrites what is stored, so nothing an older version saved lingers. */
export function cleanSavedConnections() {
  const last = readSavedConnection();
  if (last) write(STORAGE_KEY, last);
  else try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  write(SERVERS_KEY, readSavedServers());
}

// Remembers a successful connection as the last used and as a saved one.
// The list keeps its order, so rows don't jump when one is clicked.
export function saveConnection(connection) {
  const entry = storable(connection);
  const servers = readSavedServers();
  const at = servers.findIndex((s) => serverKey(s) === serverKey(entry));
  if (at >= 0) servers[at] = entry; else servers.push(entry);
  write(STORAGE_KEY, entry);
  write(SERVERS_KEY, servers);
}

export function removeSavedServer(entry) {
  write(SERVERS_KEY, readSavedServers().filter((s) => serverKey(s) !== serverKey(entry)));
  passwords.delete(serverKey(entry));
  if (serverKey(readSavedConnection()) === serverKey(entry)) {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  }
}

const passwords = new Map();
export const recallPassword = (entry) => passwords.get(serverKey(entry)) || '';
export function rememberPassword(entry, password) {
  if (password) passwords.set(serverKey(entry), password);
}

/* ---------- Errors ----------
   What went wrong in plain words, the form field to look at, and whether
   switching SSL on or off would fix it. */
export function explainFailure(err, { server, user, password, database }) {
  const { host, port } = splitServer(server);
  const { code, message } = err;
  if (/client password must be a/.test(message) || (code === '28P01' && !password)) {
    return { needsPassword: true, field: 'password', text: `Enter the password for ${user}.` };
  }
  if (code === '28P01') return { field: 'password', text: `Wrong password for ${user}, or this user doesn’t exist.` };
  if (/no encryption|SSL off/i.test(message) || /(requires?|must use) (an )?(ssl|tls|secure)/i.test(message)) {
    return { fixSsl: true, text: 'This server only accepts SSL connections.' };
  }
  if (/does not support SSL/i.test(message)) return { fixSsl: false, text: 'This server doesn’t support SSL.' };
  if (code === '28000') return { field: 'user', text: `The server refused ${user}: ${message}` };
  if (code === '3D000') return { field: 'database', text: `There is no database “${database || 'postgres'}” on this server. Enter one you can open.` };
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { field: 'host', text: `Can’t find “${host}”. Check the host name.` };
  if (code === 'ECONNREFUSED') return { field: 'port', text: `Nothing answers at ${host} on port ${port || DEFAULT_PORT}. Check the port and that Postgres is running.` };
  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || /timeout/i.test(message)) {
    return { field: 'host', text: `${host} didn’t answer in time. Check the address, and that a firewall or VPN isn’t in the way.` };
  }
  return { text: message };
}

export const isAbort = (err) => err?.name === 'AbortError';

export async function api(path, body, signal) {
  let res;
  try {
    res = await fetch(path, body === undefined ? undefined : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err; // stopped on purpose
    throw new Error("Can't reach the app server.");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.detail || json.error || `HTTP ${res.status}`), { code: json.code });
  return json;
}
