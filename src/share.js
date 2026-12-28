/* Links that open the same view elsewhere:

     <this page>?db=<database>#view=<compressed JSON>

   The view is in the fragment, which browsers never send to a server, so
   record keys and searches in it stay out of access logs. Server, user and
   password are never part of a link: whoever opens it uses their own
   connection. */
import { edgeId } from './model.js';
import { splitServer } from './connection.js';

const PREFIX = '#view=';
// Longer links get cut by some chat and mail apps; the drawn line routes,
// which can be redrawn, are left out first.
const MAX_LENGTH = 8000;

/* ---------- Encoding ---------- */
const pipe = (data, stream) => new Response(new Blob([data]).stream().pipeThrough(stream));

async function encode(value) {
  const bytes = new Uint8Array(await pipe(JSON.stringify(value), new CompressionStream('deflate-raw')).arrayBuffer());
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function decode(text) {
  const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return JSON.parse(await pipe(bytes, new DecompressionStream('deflate-raw')).text());
}

/* ---------- Building a link ---------- */
/* view: { nodes, routes, camera, hidden, selected, panes, records, migration },
   the same as readSharedView returns, except that `nodes` are React Flow's. */
export async function buildShareLink(database, { nodes, routes, ...view }) {
  const tables = nodes.map((n) => [n.id, Math.round(n.position.x), Math.round(n.position.y)]);
  const at = new Map(nodes.map((n) => [n.id, n.position]));
  const still = (id, p) => at.has(id) && Math.abs(at.get(id).x - p.x) < 0.5 && Math.abs(at.get(id).y - p.y) < 0.5;
  const lines = routes
    .filter((r) => still(r.source, r.route.source) && still(r.target, r.route.target))
    .map((r) => [r.source, r.sourceColumn, r.target, r.targetColumn, ...r.route.points.flatMap((p) => [Math.round(p.x), Math.round(p.y)])]);

  const url = new URL(window.location.pathname, window.location.origin);
  if (database) url.searchParams.set('db', database);
  const link = async (payload) => `${url}${PREFIX}${await encode(payload)}`;
  const full = await link({ v: 1, ...view, tables, lines });
  return full.length <= MAX_LENGTH ? full : link({ v: 1, ...view, tables });
}

/* ---------- Reading a link ----------
   Anyone can write a link, so only values of the expected shape are used. */
const list = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => list(v).filter((s) => typeof s === 'string');
const text = (v) => (typeof v === 'string' ? v : '');
const isText = (v) => typeof v === 'string';

function readRecords(r) {
  if (!r || !isText(r.table)) return null;
  const match = Object.entries(r.match && typeof r.match === 'object' ? r.match : {}).filter(([, v]) => isText(v));
  return {
    table: r.table,
    match: match.length ? Object.fromEntries(match) : undefined,
    search: text(r.search),
    sort: isText(r.sort?.column) ? { column: r.sort.column, desc: !!r.sort.desc } : null,
    page: Number.isInteger(r.page) && r.page > 0 ? r.page : 0,
    pageSize: [25, 50, 100, 200].includes(r.pageSize) ? r.pageSize : 50,
  };
}

function readView(raw) {
  if (raw?.v !== 1) throw new Error('Unknown link version');
  const positions = Object.fromEntries(list(raw.tables)
    .filter((t) => Array.isArray(t) && isText(t[0]) && Number.isFinite(t[1]) && Number.isFinite(t[2]))
    .map(([name, x, y]) => [name, { x, y }]));
  const routes = {};
  for (const line of list(raw.lines)) {
    const [source, sourceColumn, target, targetColumn, ...xy] = list(line);
    if (!positions[source] || !positions[target] || xy.length < 4 || xy.length % 2 || !xy.every(Number.isFinite)) continue;
    const points = [];
    for (let i = 0; i < xy.length; i += 2) points.push({ x: xy[i], y: xy[i + 1] });
    routes[edgeId({ source, sourceColumn, target, targetColumn })] = { points, source: positions[source], target: positions[target] };
  }
  const c = raw.camera;
  const camera = c && [c.x, c.y, c.zoom, c.width, c.height].every(Number.isFinite) && c.zoom > 0 && c.width > 0 && c.height > 0 ? c : null;
  const { from, to } = raw.migration || {};
  return {
    positions,
    routes,
    camera,
    hidden: strings(raw.hidden),
    selected: strings(raw.selected),
    panes: strings(raw.panes),
    records: readRecords(raw.records),
    migration: isText(to) ? { to, from: isText(from) || from === null ? from : undefined } : null,
  };
}

export const hasSharedView = () => window.location.hash.startsWith(PREFIX);

/* The view in the page's address, or null. Throws if it can't be read. */
export async function readSharedView() {
  return hasSharedView() ? readView(await decode(window.location.hash.slice(PREFIX.length))) : null;
}

/* ---------- Warnings ---------- */
const isLocalHost = (host) => /^(localhost|.+\.localhost|127(\.\d+){3}|::1|0\.0\.0\.0)$/i.test(host.replace(/^\[|\]$/g, ''));

export function shareWarnings(connection) {
  const warnings = [];
  if (isLocalHost(window.location.hostname)) {
    warnings.push('This link only opens on this computer, because the viewer runs on localhost here. To share it, open the viewer at an address others can reach.');
  }
  if (connection && isLocalHost(splitServer(connection.server).host)) {
    warnings.push('This database is on localhost. Someone using a viewer on another computer won’t find it there, or may open a different database with the same name.');
  }
  return warnings;
}
