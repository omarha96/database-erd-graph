import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BackgroundVariant, MiniMap, ReactFlow,
  useNodesState, useReactFlow, ViewportPortal,
} from '@xyflow/react';
import TableNode from './TableNode.jsx';
import RelationEdge from './RelationEdge.jsx';
import EdgeMarkers from './EdgeMarkers.jsx';
import HoverLabel from './HoverLabel.jsx';
import { exportViewPng } from './capture.js';
import { exportDiagramVectorPdf } from './pdfExport.js';
import { maxFittingFontSize, previewFontReady, previewFontSize } from './previewFont.js';
import DataPanel from './DataPanel.jsx';
import { Button, PANE_ANIMATION_MS, useColorMode, useCompact, View, Workspace } from './ui/index.js';
import theme from './theme.config.js';
import Toolbar from './Toolbar.jsx';
import ConnectionPanel from './ConnectionPanel.jsx';
import { GroupMenu, ReferencesMenu, ShareMenu } from './Menus.jsx';
import { ErdActions } from './ErdActions.js';
import { flashTable, setHoveredTable } from './highlightStore.js';
import { layoutTables } from './layout.js';
import TableListPanel from './TableListPanel.jsx';
import LogsPanel from './LogsPanel.jsx';
import { computeGroups, edgeId, normalizeSchema, parseMermaidSchema, tableSize, toMysqlDDL } from './model.js';
import { sampleSchema } from './sampleSchema.js';
import {
  api, isAbort, cleanSavedConnections, explainFailure, readSavedConnection, recallPassword, rememberPassword, saveConnection, serverKey,
} from './connection.js';
import MigrationPanel from './MigrationPanel.jsx';
import DiffView from './DiffView.jsx';
import { buildShareLink, hasSharedView, readSharedView, shareWarnings } from './share.js';
import { buildDiffLookups, applyDiffClasses, mergeForDiff } from './diff.js';

const nodeTypes = { table: TableNode };
const edgeTypes = { relation: RelationEdge };
const SAMPLE_SOURCE = { kind: 'sample', name: 'sample' };
// Past this many tables, skip rendering nodes/edges outside the viewport.
const VIRTUALIZE_THRESHOLD = 120;
// Sparseness levels for the tidy layout (multipliers on all gaps).
const SPACING_STEPS = [0.5, 0.7, 1, 1.4, 1.9, 2.6];
function readSpacing() {
  try { const v = Number(localStorage.getItem('erd-spacing')); return SPACING_STEPS.includes(v) ? v : 1; } catch { return 1; }
}

/* ---------- Saved table positions (per data source, in localStorage) ---------- */
// Keyed by server too, so same-named databases on different servers keep
// their own arrangement.
const sourceKey = (source) => `${source.kind}:${source.server ? `${source.server}/` : ''}${source.name}`;
const positionsKey = (source) => `erd-positions:${sourceKey(source)}`;
function readPositions(source) {
  try { return JSON.parse(localStorage.getItem(positionsKey(source))) || {}; } catch { return {}; }
}
function writePositions(source, nodes) {
  try {
    const positions = Object.fromEntries(nodes.map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
    localStorage.setItem(positionsKey(source), JSON.stringify(positions));
  } catch { /* storage full or blocked: positions just won't persist */ }
}
function clearPositions(source) {
  try { localStorage.removeItem(positionsKey(source)); } catch { /* ignore */ }
}
// ELK's edge routes from the last tidy layout. Each route remembers the
// table positions it was made for, so RelationEdge ignores it once
// either end has been dragged.
const routesKey = (source) => `erd-routes:${sourceKey(source)}`;
function readRoutes(source) {
  try { return JSON.parse(localStorage.getItem(routesKey(source))) || {}; } catch { return {}; }
}
function writeRoutes(source, routes) {
  try { localStorage.setItem(routesKey(source), JSON.stringify(routes)); } catch { /* ignore */ }
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// The last database opened (kept in ?db=), still valid while a migration snapshot is shown.
const openDatabaseName = () => new URLSearchParams(window.location.search).get('db') || '';

function setDbQueryParam(name, keepSharedView) {
  const url = new URL(window.location.href);
  if (!keepSharedView) url.hash = ''; // applied, or no longer relevant
  if (name) url.searchParams.set('db', name); else url.searchParams.delete('db');
  window.history.replaceState(null, '', url);
}

function buildEdges(schema, routes) {
  const rowIndex = new Map(schema.tables.map((t) => [t.name, new Map(t.columns.map((c, i) => [c.name, i]))]));
  return schema.relationships.map((r) => ({
    id: edgeId(r),
    type: 'relation',
    source: r.source,
    target: r.target,
    selectable: false,
    data: {
      sourceRow: rowIndex.get(r.source).get(r.sourceColumn) ?? 0,
      targetRow: rowIndex.get(r.target).get(r.targetColumn) ?? 0,
      label: r.sourceColumn,
      route: routes[edgeId(r)],
    },
  }));
}

export default function App() {
  const { fitView, setCenter, getInternalNode, getNodes, getViewport, setViewport } = useReactFlow();
  const [mode, toggleTheme] = useColorMode('erd-theme');
  const [source, setSource] = useState(SAMPLE_SOURCE);
  const [schema, setSchema] = useState(() => normalizeSchema(sampleSchema));
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [loading, setLoading] = useState(null); // message while a schema loads
  const loadingAbort = useRef(null); // stops the task behind the loading overlay
  /* Runs task(signal) behind the loading overlay, whose Stop button aborts
     it; the server then cancels its queries. Resolves to undefined when stopped. */
  const withLoading = useCallback(async (message, task) => {
    loadingAbort.current?.abort();
    const controller = new AbortController();
    loadingAbort.current = controller;
    setLoading(message);
    try {
      return await task(controller.signal);
    } finally {
      if (loadingAbort.current === controller) { loadingAbort.current = null; setLoading(null); }
    }
  }, []);
  const stopLoading = useCallback(() => {
    loadingAbort.current?.abort();
    loadingAbort.current = null;
    setLoading(null);
  }, []);
  const [databases, setDatabases] = useState([]);
  const [hiddenGroups, setHiddenGroups] = useState(() => new Set());
  const [groupMenuAnchor, setGroupMenuAnchor] = useState(null);
  const [refsMenu, setRefsMenu] = useState(null); // { anchor, table, column }
  const [dataTable, setDataTable] = useState(null); // table whose records are shown
  // { initial, n }: the search, sort, page or single record the panel starts with,
  // from a foreign key or a shared link; `n` re-triggers repeats.
  const [dataLink, setDataLink] = useState(null);
  const openRecords = useCallback((table, initial) => {
    setDataTable(table);
    setDataLink((l) => ({ initial, n: (l?.n || 0) + 1 }));
  }, []);
  const dataQueryRef = useRef(null); // what the records panel shows now, for sharing
  // The view of the link that was opened, until its database (and migration) is shown.
  const sharedRef = useRef(null);
  const [awaitedDatabase, setAwaitedDatabase] = useState('');
  const dropSharedView = useCallback(() => { sharedRef.current = null; setAwaitedDatabase(''); }, []);
  const pendingCamera = useRef(null); // the shared pan and zoom, until the panes have settled
  const selectDataTable = useCallback((table) => { setDataTable(table); setDataLink(null); }, []);
  const [dataOpen, setDataOpen] = useState(false);
  const small = useCompact(theme.compactBelow);
  const sourceRef = useRef(source);
  sourceRef.current = source;

  // Migration history (generated and compared by the backend)
  const [migrationHistory, setMigrationHistory] = useState([]);
  const [currentMigrationIndex, setCurrentMigrationIndex] = useState(-1);
  const [showMigrationPanel, setShowMigrationPanel] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showTableList, setShowTableList] = useState(false);
  // Table clicked on the diagram; the list panel expands and reveals it. `n` re-triggers repeat clicks.
  const [listFocus, setListFocus] = useState(null);
  const [diffResult, setDiffResult] = useState(null); // includes { from, to } indices
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [migrationError, setMigrationError] = useState(null);
  const [migrationDir, setMigrationDir] = useState(null); // where the server found the files
  const lastDiffRef = useRef(null); // still drawn while its pane slides shut
  if (diffResult) lastDiffRef.current = diffResult;
  const isSnapshot = source.kind === 'migration' || source.kind === 'diff';
  const migrationRequestRef = useRef(null); // { connection, database, migrationDir } of the history shown

  const [routes, setRoutes] = useState({});
  const [spacing, setSpacing] = useState(readSpacing);
  const spacingRef = useRef(spacing);
  spacingRef.current = spacing;
  const edges = useMemo(() => buildEdges(schema, routes), [schema, routes]);
  const groups = useMemo(() => computeGroups(schema), [schema]);
  const diffView = useMemo(
    () => (diffResult ? applyDiffClasses(nodes, edges, buildDiffLookups(diffResult)) : { nodes, edges }),
    [diffResult, nodes, edges],
  );
  const tableStats = useMemo(() => {
    const stats = new Map(schema.tables.map((t) => [t.name, { columns: t.columns.length, relations: 0 }]));
    for (const r of schema.relationships) {
      stats.get(r.source).relations++;
      if (r.target !== r.source) stats.get(r.target).relations++;
    }
    return stats;
  }, [schema]);
  const hiddenTables = useMemo(
    () => new Set(groups.filter((g) => hiddenGroups.has(g.id)).flatMap((g) => g.tables)),
    [groups, hiddenGroups],
  );

  /* ---------- Loading a schema onto the canvas ---------- */
  // `shared` is a view from a link. Its arrangement is shown but not saved,
  // so opening a link doesn't replace the user's own.
  const latestShow = useRef(0);
  const showSchema = useCallback(async (nextSchema, nextSource, presetPositions, shared) => {
    const turn = ++latestShow.current;
    const normalized = normalizeSchema(nextSchema);
    const saved = shared?.positions || presetPositions || readPositions(nextSource);
    const missing = normalized.tables.some((t) => !saved[t.name]);
    const layout = missing ? await layoutTables(normalized.tables, normalized.relationships, spacingRef.current) : null;
    if (turn !== latestShow.current) return; // a newer diagram was shown while this one was laid out
    const auto = layout?.positions || {};
    const nextRoutes = shared ? shared.routes : layout ? layout.routes : presetPositions ? {} : readRoutes(nextSource);
    if (layout && !presetPositions && !shared) writeRoutes(nextSource, nextRoutes);

    const referenced = new Map(normalized.tables.map((t) => [t.name, new Set()]));
    const neighbors = new Map(normalized.tables.map((t) => [t.name, new Set()]));
    for (const r of normalized.relationships) {
      referenced.get(r.target).add(r.targetColumn);
      neighbors.get(r.source).add(r.target);
      neighbors.get(r.target).add(r.source);
    }

    setSchema(normalized);
    setRoutes(nextRoutes);
    setSource(nextSource);
    const hidden = new Set(shared?.hidden);
    setHiddenGroups(new Set(hidden.size ? computeGroups(normalized).filter((g) => hidden.has(g.tables[0])).map((g) => g.id) : []));
    setRefsMenu(null);
    setShareMenu(null);
    pendingCamera.current = shared?.camera ?? null;
    const records = shared?.records && neighbors.has(shared.records.table) ? shared.records : null;
    if (records) openRecords(records.table, records); else selectDataTable(null);
    setDataOpen(!!shared?.panes.includes('records'));
    if (shared) {
      setShowTableList(shared.panes.includes('tables'));
      setShowLogs(shared.panes.includes('logs'));
      setShowMigrationPanel(shared.panes.includes('migrations'));
    }
    if (nextSource.kind !== 'diff') setDiffResult(null);
    if (nextSource.kind !== 'diff' && nextSource.kind !== 'migration') {
      setCurrentMigrationIndex(-1);
      setMigrationError(null);
      // Another database: its history has to be generated again.
      if (nextSource.kind !== 'db' || nextSource.name !== migrationRequestRef.current?.database) {
        migrationRequestRef.current = null;
        setMigrationHistory([]);
      }
    }
    setHoveredTable(null);
    setNodes(normalized.tables.map((t) => {
      const { width, height } = tableSize(t);
      return {
        id: t.name,
        type: 'table',
        position: saved[t.name] || auto[t.name] || { x: 0, y: 0 },
        width,
        height,
        selected: !!shared?.selected.includes(t.name),
        data: { table: t, width, referencedColumns: referenced.get(t.name), neighbors: neighbors.get(t.name) },
      };
    }));
    if (presetPositions && !shared) writePositions(nextSource, Object.entries(presetPositions).map(([id, position]) => ({ id, position })));
  }, [setNodes, openRecords, selectDataTable]);

  // Shows the area a link was made for: centered the same, zoomed out if it
  // wouldn't fit on this screen.
  const applyCamera = useCallback(({ x, y, zoom, width, height }) => {
    const { clientWidth, clientHeight } = viewportRef.current;
    const next = Math.min(3, Math.max(0.05, zoom * Math.min(1, clientWidth / width, clientHeight / height)));
    setViewport({ x: clientWidth / 2 - x * next, y: clientHeight / 2 - y * next, zoom: next });
  }, [setViewport]);

  // Fit a newly shown schema only once its tables are on the canvas.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (pendingCamera.current) applyCamera(pendingCamera.current); else fitView({ padding: 0.12, maxZoom: 1.5 });
    });
    // Again once opening panes have given the canvas its final size.
    const settled = setTimeout(() => {
      if (pendingCamera.current) applyCamera(pendingCamera.current);
      pendingCamera.current = null;
    }, PANE_ANIMATION_MS + 60);
    return () => { cancelAnimationFrame(id); clearTimeout(settled); };
  }, [schema, fitView, applyCamera]);

  /* ---------- Migration history ---------- */
  const toggleMigrationPanel = useCallback(() => setShowMigrationPanel((open) => !open), []);
  const closeMigrationPanel = useCallback(() => setShowMigrationPanel(false), []);
  const exitDiffMode = useCallback(() => setDiffResult(null), []);

  // Runs a backend call with the panel's busy/error state.
  const migrationTask = useCallback(async (message, task) => {
    setMigrationBusy(true);
    setMigrationError(null);
    try {
      await withLoading(message, task);
    } catch (err) {
      if (!isAbort(err)) setMigrationError(err.message);
    } finally { setMigrationBusy(false); }
  }, [withLoading]);

  // `history` is passed explicitly right after generating, before state has updated.
  const loadMigration = useCallback(async (index, history = migrationHistory, shared) => {
    const migration = history[index];
    if (!migration) return;
    await showSchema(migration.schema, { kind: 'migration', name: migration.id }, migration.positions, shared);
    setCurrentMigrationIndex(index);
  }, [migrationHistory, showSchema]);

  // fromIdx -1 means "an empty database", i.e. everything the first migration created.
  const showComparison = useCallback(async (fromIdx, toIdx, history, signal, shared) => {
    const from = history[fromIdx];
    const to = history[toIdx];
    const result = await api('/api/migrations/diff', { ...migrationRequestRef.current, from: from?.id, to: to.id }, signal);
    const diff = { ...result, toSchema: to.schema, from: fromIdx, to: toIdx, fromLabel: result.from, toLabel: result.to };
    await showSchema(mergeForDiff(diff), { kind: 'diff', name: `${result.from.id}..${result.to.id}` }, to.positions, shared);
    setCurrentMigrationIndex(toIdx);
    setDiffResult(diff);
  }, [showSchema]);

  const generateMigrations = useCallback(() => migrationTask('Generating the migration history…', async (signal) => {
    const request = { connection: connectionRef.current, database: openDatabaseName() };
    const history = await api('/api/migrations', request, signal);
    if (!history.migrations.length) throw new Error('No migrations found in the migration table.');
    migrationRequestRef.current = request;
    setMigrationHistory(history.migrations);
    setMigrationDir(history.migrationDir);
    // Start at the migration a link was made for, or else at the latest.
    const shared = sharedRef.current;
    const indexOf = (id) => history.migrations.findIndex((m) => m.id === id);
    const to = shared?.migration ? indexOf(shared.migration.to) : -1;
    if (shared) { dropSharedView(); setDbQueryParam(request.database); }
    if (to < 0) { await loadMigration(history.migrations.length - 1, history.migrations); return; }
    const { from } = shared.migration;
    if (from === null || (from && indexOf(from) >= 0)) await showComparison(from === null ? -1 : indexOf(from), to, history.migrations, signal, shared);
    else await loadMigration(to, history.migrations, shared);
  }), [migrationTask, loadMigration, showComparison, dropSharedView]);

  const compareMigrations = useCallback((fromIdx, toIdx) => migrationTask('Comparing migrations…', (signal) => (
    showComparison(fromIdx, toIdx, migrationHistory, signal))), [migrationTask, migrationHistory, showComparison]);

  const relayout = useCallback(async (nextSpacing = spacingRef.current, randomSeed) => {
    const visible = schema.tables.filter((t) => !hiddenTables.has(t.name));
    const { positions, routes: nextRoutes } = await layoutTables(visible, schema.relationships, nextSpacing, randomSeed);
    clearPositions(source);
    writeRoutes(source, nextRoutes);
    setRoutes(nextRoutes);
    setNodes((ns) => ns.map((n) => (positions[n.id] ? { ...n, position: positions[n.id] } : n)));
    requestAnimationFrame(() => fitView({ padding: 0.12, maxZoom: 1.5, duration: 400 }));
  }, [schema, hiddenTables, source, setNodes, fitView]);

  const randomizeLayout = () => {
    const randomSeed = Math.floor(Math.random() * 2_147_483_646) + 1;
    relayout(spacingRef.current, randomSeed);
  };

  const changeSpacing = (dir) => {
    const i = SPACING_STEPS.indexOf(spacing) + dir;
    if (i < 0 || i >= SPACING_STEPS.length) return;
    const next = SPACING_STEPS[i];
    setSpacing(next);
    try { localStorage.setItem('erd-spacing', String(next)); } catch { /* ignore */ }
    relayout(next);
  };

  /* ---------- Postgres connection ----------
     The server's .env provides the default; its password never reaches the
     browser. */
  const [connDefaults, setConnDefaults] = useState(null);
  const [connection, setConnection] = useState(null); // the one in use: { server, user, ssl, database }
  const [connecting, setConnecting] = useState(null); // the one being tried
  const [connFailure, setConnFailure] = useState(null); // { entry, text, ... }, see explainFailure
  const [connOpen, setConnOpen] = useState(false);
  const [dbError, setDbError] = useState(null); // { name, text } of a database that wouldn't open
  const connectionRef = useRef(null); // the same as `connection`, with its password
  const connectAttempt = useRef(null);

  const loadDatabase = useCallback((name) => withLoading(`Loading schema for "${name}"…`, async (signal) => {
    setDbError(null);
    try {
      const body = await api('/api/schema', { connection: connectionRef.current, database: name }, signal);
      const shared = sharedRef.current?.database === name ? sharedRef.current : null;
      const waits = !!shared?.migration; // its migrations have to be generated first
      await showSchema(body, { kind: 'db', name, server: connectionRef.current.server }, undefined, waits ? null : shared);
      if (waits) setShowMigrationPanel(true); else dropSharedView();
      setDbQueryParam(name, waits);
      return true;
    } catch (err) {
      if (isAbort(err)) return false; // stopped: keep showing what was there
      setDbError({ name, text: err.message });
      setConnOpen(true);
      return false;
    }
  }), [showSchema, withLoading, dropSharedView]);

  const showSample = useCallback(() => {
    dropSharedView();
    setDbQueryParam('');
    return showSchema(sampleSchema, SAMPLE_SOURCE);
  }, [showSchema, dropSharedView]);

  // Lists the server's databases; on success it becomes the one in use.
  // Resolves to the list, or null if it failed or another attempt replaced it.
  const connect = useCallback(async (entry) => {
    connectAttempt.current?.abort();
    const attempt = new AbortController();
    connectAttempt.current = attempt;
    const conn = { ...entry, password: entry.password || recallPassword(entry) };
    setConnecting(entry);
    setConnFailure(null);
    try {
      const body = await api('/api/databases', { connection: conn }, attempt.signal);
      if (attempt.signal.aborted) return null;
      const next = { server: body.server, user: body.user, ssl: !!conn.ssl, database: conn.database };
      // The open diagram belongs to the previous server.
      const previous = connectionRef.current;
      if (previous && serverKey(previous) !== serverKey(next) && !['sample', 'import'].includes(sourceRef.current.kind)) await showSample();
      connectionRef.current = { ...next, password: conn.password };
      rememberPassword(next, conn.password);
      saveConnection(next);
      setConnection(next);
      setDatabases(body.databases);
      setDbError(null);
      return body.databases;
    } catch (err) {
      if (!attempt.signal.aborted) setConnFailure({ entry, ...explainFailure(err, conn) });
      return null;
    } finally {
      if (connectAttempt.current === attempt) setConnecting(null);
    }
  }, [showSample]);
  const cancelConnect = useCallback(() => {
    connectAttempt.current?.abort();
    connectAttempt.current = null;
    setConnecting(null);
  }, []);

  // Boot: sample schema, then the last used (or default) server, and the
  // database in ?db= if there is one.
  useEffect(() => {
    cleanSavedConnections();
    showSchema(sampleSchema, SAMPLE_SOURCE);
    // A link pasted over this page's address only changes the fragment.
    const onHashChange = () => { if (hasSharedView()) window.location.reload(); };
    window.addEventListener('hashchange', onHashChange);
    (async () => {
      const shared = await readSharedView().catch(() => {
        alert('The view in this link can’t be read; it may have been cut off. Ask for the link again.');
        return null;
      });
      if (shared && openDatabaseName()) {
        sharedRef.current = { ...shared, database: openDatabaseName() };
        setAwaitedDatabase(openDatabaseName());
      } else if (shared) {
        await showSchema(sampleSchema, SAMPLE_SOURCE, undefined, shared);
        setDbQueryParam('');
      }
      const defaults = await api('/api/connection').catch(() => null);
      setConnDefaults(defaults);
      if (connectAttempt.current) return; // the user was faster
      const entry = readSavedConnection() || (defaults && { server: defaults.server, user: defaults.user, ssl: defaults.ssl });
      const names = entry && await connect(entry);
      if (names?.includes(openDatabaseName())) loadDatabase(openDatabaseName());
    })();
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // On a small screen the panel covers much of the canvas: close it to show the result.
  const openDatabase = async (name) => {
    if (small) setConnOpen(false);
    if (await loadDatabase(name) && small) setTimeout(() => { if (!pendingCamera.current) fitView({ padding: 0.12, maxZoom: 1.5, duration: 250 }); }, PANE_ANIMATION_MS);
  };
  // Connects from the panel, and opens the database if it's clear which one.
  const onConnect = async (entry) => {
    // Set when the page was reloaded and only the password was missing.
    const interrupted = !connectionRef.current && serverKey(readSavedConnection()) === serverKey(entry) && openDatabaseName();
    const names = await connect(entry);
    if (!names) return false;
    const wanted = [sharedRef.current?.database, interrupted, entry.database, names.length === 1 && names[0]].find((name) => names.includes(name));
    if (wanted) openDatabase(wanted);
    return true;
  };

  /* ---------- Group filter: hide tables instead of re-rendering ---------- */
  useEffect(() => {
    setNodes((ns) => ns.map((n) => (n.hidden === hiddenTables.has(n.id) ? n : { ...n, hidden: hiddenTables.has(n.id) })));
  }, [hiddenTables, setNodes]);

  const toggleGroup = (id, on) => setHiddenGroups((prev) => {
    const next = new Set(prev);
    if (on) next.delete(id); else next.add(id);
    return next;
  });

  /* ---------- FK navigation & reverse references ---------- */
  const hiddenRef = useRef(hiddenTables);
  hiddenRef.current = hiddenTables;
  const actions = useMemo(() => ({
    goToTable: (table, column) => {
      const node = getInternalNode(table);
      if (!node || hiddenRef.current.has(table)) return;
      const { x, y } = node.internals.positionAbsolute;
      setCenter(x + (node.measured?.width ?? 0) / 2, y + (node.measured?.height ?? 0) / 2,
        { zoom: Math.max(getViewport().zoom, 0.8), duration: 450 });
      flashTable(table, column);
    },
    showReferences: (anchor, table, column) => setRefsMenu({ anchor: anchor.getBoundingClientRect(), table, column }),
  }), [getInternalNode, setCenter, getViewport]);

  const references = useMemo(() => {
    if (!refsMenu) return [];
    return schema.relationships.filter((r) => r.target === refsMenu.table && r.targetColumn === refsMenu.column);
  }, [refsMenu, schema]);

  /* ---------- Records of the selected table ---------- */
  const fetchRows = useMemo(() => (source.kind === 'db'
    ? (params, signal) => api('/api/rows', { connection: connectionRef.current, database: source.name, ...params }, signal)
    : null), [source]);
  // Closing keeps the table (and its page and search) for when it reopens.
  const closeData = useCallback(() => setDataOpen(false), []);
  // Migration snapshots have no records, so clicking a table there opens nothing.
  // Clicking a table shows its records; clicking it again while they show closes them.
  const showData = (table) => {
    if (isSnapshot) return;
    if (dataOpen && dataTable === table) { setDataOpen(false); return; }
    selectDataTable(table);
    setDataOpen(true);
  };
  // A foreign key value clicked in the records: show the record it references.
  const followLink = useCallback((table, match) => {
    const group = groups.find((g) => g.tables.includes(table));
    if (group) toggleGroup(group.id, true); // the panel only shows visible tables
    openRecords(table, { match });
    actions.goToTable(table);
  }, [groups, actions, openRecords]);
  const shownDataTable = dataTable && !hiddenTables.has(dataTable) ? dataTable : null;
  // Opening the panel shrinks the canvas: pan up if it would cover the table.
  useEffect(() => {
    if (!dataOpen || !shownDataTable) return undefined;
    const id = setTimeout(() => { // once the pane has finished opening
      const node = getInternalNode(shownDataTable);
      if (!node || pendingCamera.current) return;
      const { x, y, zoom: z } = getViewport();
      const margin = 16;
      const top = node.internals.positionAbsolute.y * z + y;
      const bottom = top + (node.measured?.height ?? 0) * z;
      const shift = Math.min(bottom + margin - viewportRef.current.clientHeight, top - margin);
      if (shift > 0) setViewport({ x, y: y - shift, zoom: z }, { duration: 250 });
    }, PANE_ANIMATION_MS);
    return () => clearTimeout(id);
  }, [dataOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // The diff opens right after its diagram was fitted to the taller canvas.
  const diffOpen = !!diffResult;
  useEffect(() => {
    if (!diffOpen) return undefined;
    const id = setTimeout(() => { if (!pendingCamera.current) fitView({ padding: 0.12, maxZoom: 1.5, duration: 250 }); }, PANE_ANIMATION_MS);
    return () => clearTimeout(id);
  }, [diffOpen, fitView]);

  /* ---------- Sharing the view ---------- */
  const [shareMenu, setShareMenu] = useState(null); // { anchor, link, record, warnings, note }
  // `record` ({ table, match }) shares the view with just that record open.
  const openShareMenu = async (anchor, record) => {
    if (source.kind === 'import') {
      setShareMenu({ anchor, note: 'An imported diagram only exists in this browser, so a link can’t open it. Use Export diagram and share the file instead.' });
      return;
    }
    const { x, y, zoom } = getViewport();
    const { clientWidth: width, clientHeight: height } = viewportRef.current;
    const shown = getNodes();
    const at = (i) => (i < 0 ? null : migrationHistory[i].id);
    const migration = !isSnapshot || currentMigrationIndex < 0 ? undefined
      : diffResult ? { from: at(diffResult.from), to: at(diffResult.to) } : { to: at(currentMigrationIndex) };
    try {
      const link = await buildShareLink(databaseName, {
        nodes: shown,
        routes: schema.relationships.filter((r) => routes[edgeId(r)]).map((r) => ({ ...r, route: routes[edgeId(r)] })),
        camera: { x: Math.round((width / 2 - x) / zoom), y: Math.round((height / 2 - y) / zoom), zoom: Number(zoom.toFixed(3)), width, height },
        hidden: groups.filter((g) => hiddenGroups.has(g.id)).map((g) => g.tables[0]),
        selected: shown.filter((n) => n.selected).map((n) => n.id),
        panes: [showTableList && 'tables', (dataOpen || record) && 'records', showLogs && 'logs', showMigrationPanel && 'migrations'].filter(Boolean),
        records: record || (dataTable ? { table: dataTable, ...dataQueryRef.current } : undefined),
        migration,
      });
      setShareMenu({
        anchor,
        link,
        record,
        warnings: shareWarnings(source.kind === 'sample' ? null : connection),
        note: migration && 'Whoever opens it generates the migration history first; then this migration is shown.',
      });
    } catch (err) {
      alert(`Could not make a link:\n${err.message}`);
    }
  };
  const openShareMenuRef = useRef(openShareMenu);
  openShareMenuRef.current = openShareMenu;
  const shareRecord = useCallback((anchor, record) => openShareMenuRef.current(anchor, record), []);
  const closeShareMenu = useCallback(() => setShareMenu(null), []);

  /* ---------- Export / import ---------- */
  const exportJson = () => {
    const positions = Object.fromEntries(nodes.map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
    const payload = { version: 2, source: source.name, ...schema, positions };
    download(`erd-${source.name}.json`, JSON.stringify(payload, null, 2), 'application/json');
  };
  const [exporting, setExporting] = useState(false);
  const runExport = async (fn) => {
    setExporting(true);
    try { await fn(); } catch (err) { alert(`Export failed:\n${err.message}`); } finally { setExporting(false); }
  };
  const exportPng = () => runExport(() => exportViewPng(viewportRef.current.querySelector('.react-flow'), `erd-${source.name}.png`));
  const exportPdf = () => runExport(() => exportDiagramVectorPdf(getNodes(), edges, `erd-${source.name}.pdf`));
  const exportSql = () => download(`erd-${source.name}.sql`, toMysqlDDL(schema), 'application/sql');
  const importFile = async (file) => {
    try {
      const payload = JSON.parse(await file.text());
      let imported;
      if (Array.isArray(payload.tables)) imported = payload;
      else if (typeof payload.diagram === 'string') imported = parseMermaidSchema(payload.diagram, payload.fkTargets);
      else throw new Error('File has neither "tables" nor a legacy "diagram" field');
      setDbQueryParam('');
      dropSharedView();
      await showSchema(imported, { kind: 'import', name: payload.source || file.name.replace(/\.json$/, '') }, payload.positions);
    } catch (err) {
      alert(`Could not import diagram:\n${err.message}`);
    }
  };

  /* ---------- Keyboard: 0 fit, +/- zoom, arrows pan ---------- */
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (t.closest?.('.ui-split-pane')) return; // arrows scroll the pane there
      // React Flow selects the focused table on Enter/Space; show its records too.
      if ((e.key === 'Enter' || e.key === ' ') && t.matches?.('.react-flow__node')) { showData(t.dataset.id); return; }
      const vp = getViewport();
      const step = 60;
      const pan = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [step, 0], ArrowRight: [-step, 0] }[e.key];
      if (e.key === '0') fitView({ padding: 0.12, maxZoom: 1.5, duration: 400 });
      else if (e.key === '+' || e.key === '=') zoomBy(0.15);
      else if (e.key === '-' || e.key === '_') zoomBy(-0.15);
      else if (e.key === 'm' || e.key === 'M') toggleMigrationPanel();
      else if (pan) setViewport({ x: vp.x + pan[0], y: vp.y + pan[1], zoom: vp.zoom }, { duration: 120 });
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const viewportRef = useRef(null);
  const zoomBy = (delta) => {
    const { x, y, zoom } = getViewport();
    const next = Math.min(3, Math.max(0.05, zoom + delta));
    const rect = viewportRef.current.getBoundingClientRect();
    const cx = rect.width / 2, cy = rect.height / 2;
    setViewport({ x: cx - ((cx - x) * next) / zoom, y: cy - ((cy - y) * next) / zoom, zoom: next }, { duration: 150 });
  };
  // The zoom level is read when needed, not subscribed to: subscribing
  // re-rendered the whole app on every zoom frame (only the toolbar's
  // percentage shows it, see ZoomValue in Toolbar.jsx).

  /* ---------- Hold Ctrl: names-only map preview ----------
     Only kicks in after Ctrl has been held on its own for a moment, so
     Ctrl+scroll, Ctrl+click or keyboard shortcuts don't flash it. */
  const [namesPreview, setNamesPreview] = useState(false);
  const [fontReady, setFontReady] = useState(false);
  useEffect(() => { previewFontReady.then(() => setFontReady(true)); }, []);
  // Sized from the zoom at the moment the preview opens and then frozen,
  // so zooming while Ctrl is held scales the labels with the canvas
  // instead of re-wrapping them every frame (that was the "shaking").
  const fitMax = useMemo(() => (fontReady ? maxFittingFontSize(nodes.filter((n) => !n.hidden)) : 16), [fontReady, schema, hiddenTables]); // eslint-disable-line react-hooks/exhaustive-deps
  const previewFont = useMemo(
    () => (namesPreview ? previewFontSize(getViewport().zoom, fitMax) : null),
    [namesPreview, fitMax],
  );
  useEffect(() => {
    const HOLD_MS = 180;
    let timer;
    const cancel = () => { clearTimeout(timer); timer = undefined; setNamesPreview(false); };
    const down = (e) => {
      if (e.key !== 'Control') { cancel(); return; }
      if (!e.repeat && !timer) timer = setTimeout(() => setNamesPreview(true), HOLD_MS);
    };
    const up = (e) => { if (e.key === 'Control') cancel(); };
    // Using Ctrl as a modifier for the pointer means it isn't a "hold".
    // Capture phase: React Flow stops wheel/pointer events from bubbling.
    const pointer = () => { if (timer) { clearTimeout(timer); timer = undefined; } };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('wheel', pointer, { passive: true, capture: true });
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('wheel', pointer, true);
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, []);

  const databaseName = ['db', 'migration', 'diff'].includes(source.kind) ? openDatabaseName() : '';
  const panes = [
    {
      id: 'connection-pane',
      label: 'databases',
      side: 'left',
      open: connOpen,
      onOpenChange: setConnOpen,
      defaultSize: 0.25,
      compactSize: 0.65,
      minSize: small ? 200 : 260,
      content: (
        <ConnectionPanel
          open={connOpen}
          defaults={connDefaults}
          connected={connection}
          connecting={connecting}
          failure={connFailure}
          databases={databases}
          database={databaseName}
          databaseError={dbError}
          showsSample={source.kind === 'sample'}
          onConnect={onConnect}
          onCancelConnect={cancelConnect}
          onRefresh={() => connect(connection)}
          onOpenDatabase={openDatabase}
          onShowSample={showSample}
          onClose={() => setConnOpen(false)}
        />
      ),
    },
    {
      id: 'table-list-pane',
      label: 'tables',
      side: 'left',
      open: showTableList,
      onOpenChange: setShowTableList,
      defaultSize: 0.22,
      minSize: small ? 180 : 220,
      content: (
        <TableListPanel
          tables={schema.tables}
          focus={listFocus}
          onGoToTable={actions.goToTable}
          onClose={() => setShowTableList(false)}
        />
      ),
    },
    {
      id: 'migration-pane',
      label: 'migrations',
      side: 'right',
      open: showMigrationPanel,
      onOpenChange: setShowMigrationPanel,
      defaultSize: 0.27,
      minSize: small ? 150 : 240,
      content: (
        <MigrationPanel
          database={databaseName}
          migrations={migrationHistory}
          migrationDir={migrationDir}
          currentIndex={currentMigrationIndex}
          diffPair={diffResult}
          busy={migrationBusy}
          error={migrationError}
          onGenerate={generateMigrations}
          onLoad={loadMigration}
          onCompare={compareMigrations}
          onShowLive={isSnapshot ? () => loadDatabase(openDatabaseName()) : null}
          onClose={closeMigrationPanel}
        />
      ),
    },
    {
      id: 'diff-pane',
      label: 'schema diff',
      side: 'bottom',
      open: diffOpen,
      onOpenChange: exitDiffMode,
      defaultSize: 0.35,
      minSize: 120,
      content: (
        <DiffView
          diffResult={lastDiffRef.current}
          fromMigration={lastDiffRef.current?.fromLabel}
          toMigration={lastDiffRef.current?.toLabel}
          onNavigateToTable={actions.goToTable}
          onClose={exitDiffMode}
        />
      ),
    },
    {
      id: 'data-pane',
      label: 'records',
      side: 'bottom',
      open: dataOpen,
      onOpenChange: setDataOpen,
      defaultSize: 0.42,
      content: <DataPanel view={`${shownDataTable}:${dataLink?.n ?? ''}`} table={shownDataTable} initial={dataLink?.initial} queryRef={dataQueryRef} onFollow={followLink} onShareRecord={shareRecord} fetchRows={fetchRows} snapshot={isSnapshot} onClose={closeData} />,
    },
    {
      id: 'logs-pane',
      label: 'logs',
      side: 'bottom',
      open: showLogs,
      onOpenChange: setShowLogs,
      defaultSize: 0.35,
      minSize: 140,
      content: <LogsPanel open={showLogs} onClose={() => setShowLogs(false)} />,
    },
  ];

  const canvas = (
    <View
      id="canvas"
      ref={viewportRef}
      aria-label="Diagram"
      className={[source.kind === 'sample' && 'placeholder', namesPreview && 'names-preview'].filter(Boolean).join(' ')}
      style={previewFont ? { '--preview-font': `${previewFont}px` } : undefined}
    >
      <ErdActions.Provider value={actions}>
        <ReactFlow
          nodes={diffView.nodes}
          edges={diffView.edges}
          onNodesChange={onNodesChange}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          colorMode={mode}
          minZoom={0.05}
          maxZoom={3}
          nodesConnectable={false}
          edgesFocusable={false}
          onlyRenderVisibleElements={schema.tables.length > VIRTUALIZE_THRESHOLD}
          onNodeDragStop={() => writePositions(sourceRef.current, getNodes())}
          onNodeMouseEnter={(_, n) => setHoveredTable(n.id)}
          onNodeMouseLeave={() => setHoveredTable(null)}
          onNodeClick={(_, n) => { setListFocus((f) => ({ name: n.id, n: (f?.n || 0) + 1 })); showData(n.id); }}
          // Dragging selects a table: an open panel follows, a closed one stays closed.
          onNodeDragStart={(_, n) => { if (dataOpen && n.id !== dataTable) selectDataTable(n.id); }}
          onPaneClick={() => { setRefsMenu(null); closeData(); }}
          onMoveStart={() => setRefsMenu(null)}
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
          {/* Inside the viewport so image/PDF exports include the markers. */}
          <ViewportPortal><EdgeMarkers /></ViewportPortal>
          <MiniMap pannable zoomable nodeColor="var(--erd-header)" nodeBorderRadius={4} className="erd-minimap" style={small ? { width: 72, height: 54, margin: 8 } : undefined} />
        </ReactFlow>
      </ErdActions.Provider>
      <HoverLabel stats={tableStats} />
      {source.kind === 'sample' && (
        <button type="button" id="placeholder-banner" onClick={() => setConnOpen(true)}>
          {awaitedDatabase && !connecting && !loading
            ? <>This link shows “{awaitedDatabase}”. <span>Connect to the server that has it</span></>
            : <>Sample data. <span>{connection ? 'Choose a database' : 'Connect to a database'}</span></>}
        </button>
      )}
    </View>
  );

  const toolbar = (
    <Toolbar
      dataOpen={dataOpen}
      onToggleData={() => setDataOpen((open) => !open)}
      sourceName={databaseName || (source.kind === 'import' ? source.name : 'Sample data')}
      connectionLabel={connection ? `${connection.user}@${connection.server}` : connecting ? 'connecting…' : 'not connected'}
      connected={!!connection || !!connecting}
      connectionOpen={connOpen}
      onToggleConnection={() => setConnOpen((open) => !open)}
      groupsActive={hiddenGroups.size > 0}
      onToggleGroupMenu={(rect) => setGroupMenuAnchor((a) => (a ? null : rect))}
      onRelayout={() => relayout()}
      onRandomizeLayout={randomizeLayout}
      spacing={spacing}
      spacingSteps={SPACING_STEPS}
      onSpacing={changeSpacing}
      onZoomIn={() => zoomBy(0.15)}
      onZoomOut={() => zoomBy(-0.15)}
      onFit={() => fitView({ padding: 0.12, maxZoom: 1.5, duration: 400 })}
      mode={mode}
      onToggleTheme={toggleTheme}
      onShare={(rect) => (shareMenu ? closeShareMenu() : openShareMenu(rect))}
      shareOpen={!!shareMenu}
      onExportJson={exportJson}
      onExportSql={exportSql}
      onExportPng={exportPng}
      onExportPdf={exportPdf}
      exporting={exporting}
      onImport={importFile}
      disabled={!!loading}
      showMigrationPanel={showMigrationPanel}
      onToggleMigrationPanel={toggleMigrationPanel}
      showTableList={showTableList}
      onToggleTableList={() => setShowTableList((v) => !v)}
      showLogs={showLogs}
      onToggleLogs={() => setShowLogs((v) => !v)}
    />
  );

  return (
    <Workspace
      storageKey="erd-panes"
      compactBelow={theme.compactBelow}
      main={canvas}
      panes={panes}
      toolbar={toolbar}
    >
      <h1 className="sr-only">Database ERD viewer</h1>
      {groupMenuAnchor && (
        <GroupMenu
          anchor={groupMenuAnchor}
          groups={groups}
          hiddenGroups={hiddenGroups}
          onToggle={toggleGroup}
          onAll={() => setHiddenGroups(new Set())}
          onNone={() => setHiddenGroups(new Set(groups.map((g) => g.id)))}
          onClose={() => setGroupMenuAnchor(null)}
        />
      )}
      {shareMenu && <ShareMenu {...shareMenu} database={databaseName} onClose={closeShareMenu} />}
      {refsMenu && (
        <ReferencesMenu
          anchor={refsMenu.anchor}
          title={`${refsMenu.table}.${refsMenu.column}`}
          references={references}
          onPick={(r) => { setRefsMenu(null); actions.goToTable(r.source, r.sourceColumn); }}
          onClose={() => setRefsMenu(null)}
        />
      )}
      {loading && (
        <div id="loading-overlay" role="alertdialog" aria-label={loading} onKeyDown={(e) => { if (e.key === 'Escape') stopLoading(); }}>
          <div className="loading-card">
            <div className="loading-spinner" aria-hidden="true" />
            <div className="loading-text">{loading}</div>
            <Button variant="link" onClick={stopLoading} autoFocus>Stop</Button>
            <span className="loading-hint">Press Esc to stop · details in the Logs view</span>
          </div>
        </div>
      )}
    </Workspace>
  );
}
