import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BackgroundVariant, MiniMap, ReactFlow,
  useNodesState, useReactFlow, useStore, ViewportPortal,
} from '@xyflow/react';
import TableNode from './TableNode.jsx';
import RelationEdge from './RelationEdge.jsx';
import EdgeMarkers from './EdgeMarkers.jsx';
import HoverLabel from './HoverLabel.jsx';
import { exportViewPng } from './capture.js';
import { exportDiagramVectorPdf } from './pdfExport.js';
import { maxFittingFontSize, previewFontReady, previewFontSize } from './previewFont.js';
import DataPanel from './DataPanel.jsx';
import SplitPane from './SplitPane.jsx';
import Toolbar from './Toolbar.jsx';
import { ConnectionMenu, GroupMenu, ReferencesMenu } from './Menus.jsx';
import { ErdActions } from './ErdActions.js';
import { flashTable, setHoveredTable } from './highlightStore.js';
import { layoutTables } from './layout.js';
import { computeGroups, edgeId, normalizeSchema, parseMermaidSchema, tableSize, toMysqlDDL } from './model.js';
import { sampleSchema } from './sampleSchema.js';
import { api, clearSavedConnection, readSavedConnection, saveConnection } from './connection.js';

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

// Panes below the canvas: the records' share of the height, and whether
// the toolbar is shown.
const DEFAULT_DATA_SIZE = 0.42;
function readPanes() {
  try {
    const { dataSize, toolbarOpen } = JSON.parse(localStorage.getItem('erd-panes')) || {};
    return { dataSize: dataSize > 0 && dataSize < 1 ? dataSize : DEFAULT_DATA_SIZE, toolbarOpen: toolbarOpen !== false };
  } catch { return { dataSize: DEFAULT_DATA_SIZE, toolbarOpen: true }; }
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

function setDbQueryParam(name) {
  const url = new URL(window.location.href);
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
  const [mode, setMode] = useState(() => document.documentElement.dataset.mode || 'light');
  const [source, setSource] = useState(SAMPLE_SOURCE);
  const [schema, setSchema] = useState(() => normalizeSchema(sampleSchema));
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [loading, setLoading] = useState(null); // message while a schema loads
  const [databases, setDatabases] = useState([]);
  const [hiddenGroups, setHiddenGroups] = useState(() => new Set());
  const [groupMenuAnchor, setGroupMenuAnchor] = useState(null);
  const [refsMenu, setRefsMenu] = useState(null); // { anchor, table, column }
  const [dataTable, setDataTable] = useState(null); // table whose records are shown
  const [dataOpen, setDataOpen] = useState(false);
  const [panes, setPanes] = useState(readPanes);
  useEffect(() => {
    try { localStorage.setItem('erd-panes', JSON.stringify(panes)); } catch { /* ignore */ }
  }, [panes]);
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const [routes, setRoutes] = useState({});
  const [spacing, setSpacing] = useState(readSpacing);
  const spacingRef = useRef(spacing);
  spacingRef.current = spacing;
  const edges = useMemo(() => buildEdges(schema, routes), [schema, routes]);
  const groups = useMemo(() => computeGroups(schema), [schema]);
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
  const showSchema = useCallback(async (nextSchema, nextSource, presetPositions) => {
    const normalized = normalizeSchema(nextSchema);
    const saved = presetPositions || readPositions(nextSource);
    const missing = normalized.tables.some((t) => !saved[t.name]);
    const layout = missing ? await layoutTables(normalized.tables, normalized.relationships, spacingRef.current) : null;
    const auto = layout?.positions || {};
    const nextRoutes = layout ? layout.routes : presetPositions ? {} : readRoutes(nextSource);
    if (layout && !presetPositions) writeRoutes(nextSource, nextRoutes);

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
    setHiddenGroups(new Set());
    setRefsMenu(null);
    setDataTable(null);
    setDataOpen(false);
    setHoveredTable(null);
    setNodes(normalized.tables.map((t) => {
      const { width, height } = tableSize(t);
      return {
        id: t.name,
        type: 'table',
        position: saved[t.name] || auto[t.name] || { x: 0, y: 0 },
        width,
        height,
        data: { table: t, width, referencedColumns: referenced.get(t.name), neighbors: neighbors.get(t.name) },
      };
    }));
    if (presetPositions) writePositions(nextSource, Object.entries(presetPositions).map(([id, position]) => ({ id, position })));
    requestAnimationFrame(() => fitView({ padding: 0.12, maxZoom: 1.5 }));
  }, [fitView, setNodes]);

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
     Settings come from the connection menu; blank fields fall back to the
     server's .env (whose password never reaches the browser). */
  const [connDefaults, setConnDefaults] = useState(null);
  const [connection, setConnection] = useState(null); // { server, user, password, ssl }
  const [connInfo, setConnInfo] = useState(null); // { server, user } of the last successful connect
  const [connMenuAnchor, setConnMenuAnchor] = useState(null);
  // Refs are updated synchronously by connect(), so a load that follows
  // it in the same tick already sees the new server.
  const connectionRef = useRef(connection);
  const connInfoRef = useRef(connInfo);

  const loadDatabase = useCallback(async (name) => {
    setLoading(`Loading schema for "${name}"…`);
    try {
      const body = await api('/api/schema', { connection: connectionRef.current, database: name });
      await showSchema(body, { kind: 'db', name, server: connInfoRef.current?.server });
      setDbQueryParam(name);
    } catch (err) {
      alert(`Could not load schema from "${name}":\n${err.message}\n\nCheck the connection settings and that Postgres is reachable.`);
      setDbQueryParam('');
    } finally {
      setLoading(null);
    }
  }, [showSchema]);

  // Lists the server's databases; on success these settings become current.
  const connect = useCallback(async (conn) => {
    const body = await api('/api/databases', { connection: conn });
    setConnection(conn);
    connectionRef.current = conn;
    connInfoRef.current = { server: body.server, user: body.user };
    setConnInfo(connInfoRef.current);
    setDatabases(body.databases);
    return body;
  }, []);

  // Boot: sample schema, then .env defaults + saved settings, then the
  // database list (and ?db= if present).
  useEffect(() => {
    showSchema(sampleSchema, SAMPLE_SOURCE);
    (async () => {
      const defaults = await api('/api/connection').catch(() => null);
      setConnDefaults(defaults);
      const saved = readSavedConnection();
      const conn = {
        server: saved?.server ?? defaults?.server ?? '',
        user: saved?.user ?? defaults?.user ?? '',
        password: '',
        ssl: saved?.ssl ?? defaults?.ssl ?? false,
      };
      setConnection(conn);
      connectionRef.current = conn;
      try {
        const body = await connect(conn);
        saveConnection(conn);
        const wanted = new URL(window.location.href).searchParams.get('db');
        if (wanted && body.databases.includes(wanted)) loadDatabase(wanted);
      } catch (err) {
        console.warn('Could not list databases:', err.message);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onConnect = async (conn) => {
    const body = await connect(conn);
    saveConnection(conn);
    // The open diagram belongs to the previous server; go back to the sample.
    if (source.kind === 'db') { setDbQueryParam(''); showSchema(sampleSchema, SAMPLE_SOURCE); }
    return body;
  };
  const onResetConnection = () => {
    clearSavedConnection();
    return { server: connDefaults?.server ?? '', user: connDefaults?.user ?? '', password: '', ssl: connDefaults?.ssl ?? false };
  };

  const onSelectDatabase = (name) => {
    if (name) loadDatabase(name);
    else { setDbQueryParam(''); showSchema(sampleSchema, SAMPLE_SOURCE); }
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
  const showData = (table) => { setDataTable(table); setDataOpen(true); };
  const shownDataTable = dataTable && !hiddenTables.has(dataTable) ? dataTable : null;
  // Opening the panel shrinks the canvas: pan up if it would cover the table.
  useEffect(() => {
    if (!dataOpen || !shownDataTable) return undefined;
    const id = setTimeout(() => { // once the pane has finished opening
      const node = getInternalNode(shownDataTable);
      if (!node) return;
      const { x, y, zoom: z } = getViewport();
      const margin = 16;
      const top = node.internals.positionAbsolute.y * z + y;
      const bottom = top + (node.measured?.height ?? 0) * z;
      const shift = Math.min(bottom + margin - viewportRef.current.clientHeight, top - margin);
      if (shift > 0) setViewport({ x, y: y - shift, zoom: z }, { duration: 250 });
    }, 260);
    return () => clearTimeout(id);
  }, [dataOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- Theme ---------- */
  const toggleTheme = () => {
    const next = mode === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.mode = next;
    try { localStorage.setItem('erd-theme', next); } catch { /* ignore */ }
    setMode(next);
  };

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
      if (t.closest?.('#data-panel')) return; // arrows scroll the records there
      // React Flow selects the focused table on Enter/Space; show its records too.
      if ((e.key === 'Enter' || e.key === ' ') && t.matches?.('.react-flow__node')) { showData(t.dataset.id); return; }
      const vp = getViewport();
      const step = 60;
      const pan = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [step, 0], ArrowRight: [-step, 0] }[e.key];
      if (e.key === '0') fitView({ padding: 0.12, maxZoom: 1.5, duration: 400 });
      else if (e.key === '+' || e.key === '=') zoomBy(0.15);
      else if (e.key === '-' || e.key === '_') zoomBy(-0.15);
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
  const zoom = useStore((s) => s.transform[2]);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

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
    () => (namesPreview ? previewFontSize(zoomRef.current, fitMax) : null),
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

  return (
    <div id="erd-wrap" data-view-mode={source.kind === 'sample' ? 'placeholder' : 'live'}>
      <h1 className="sr-only">Database ERD viewer</h1>
      <div
        id="erd-viewport"
        ref={viewportRef}
        className={namesPreview ? 'names-preview' : undefined}
        style={previewFont ? { '--preview-font': `${previewFont}px` } : undefined}
      >
        <ErdActions.Provider value={actions}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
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
            onNodeClick={(_, n) => showData(n.id)}
            // Dragging selects a table: an open panel follows, a closed one stays closed.
            onNodeDragStart={(_, n) => { if (dataOpen) setDataTable(n.id); }}
            onPaneClick={() => { setRefsMenu(null); closeData(); }}
            onMoveStart={() => setRefsMenu(null)}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
            {/* Inside the viewport so image/PDF exports include the markers. */}
            <ViewportPortal><EdgeMarkers /></ViewportPortal>
            <MiniMap pannable zoomable nodeColor="var(--erd-header)" nodeBorderRadius={4} className="erd-minimap" />
          </ReactFlow>
        </ErdActions.Provider>
        <HoverLabel stats={tableStats} />
        {source.kind === 'sample' && (
          <div id="placeholder-banner">Sample data — not a real schema. Pick a database below to load your actual tables.</div>
        )}
      </div>

      <SplitPane
        id="data-pane"
        label="records"
        open={dataOpen}
        onOpenChange={setDataOpen}
        size={panes.dataSize}
        defaultSize={DEFAULT_DATA_SIZE}
        onSizeChange={(dataSize) => setPanes((p) => ({ ...p, dataSize }))}
        minSize={150}
        canvasRef={viewportRef}
        hideDividerWhenClosed
      >
        <DataPanel key={shownDataTable} table={shownDataTable} fetchRows={fetchRows} onClose={closeData} />
      </SplitPane>

      <SplitPane
        id="toolbar-pane"
        label="toolbar"
        open={panes.toolbarOpen}
        onOpenChange={(toolbarOpen) => setPanes((p) => ({ ...p, toolbarOpen }))}
        canvasRef={viewportRef}
      >
        <Toolbar
          dataOpen={dataOpen}
          onToggleData={() => setDataOpen((open) => !open)}
          databases={databases}
          connectionLabel={connInfo ? `${connInfo.user}@${connInfo.server}` : 'not connected, click to set up'}
          connected={!!connInfo}
          onToggleConnectionMenu={(rect) => setConnMenuAnchor((a) => (a ? null : rect))}
          selectedDatabase={source.kind === 'db' ? source.name : ''}
          onSelectDatabase={onSelectDatabase}
          groupsActive={hiddenGroups.size > 0}
          onToggleGroupMenu={(rect) => setGroupMenuAnchor((a) => (a ? null : rect))}
          onRelayout={() => relayout()}
          onRandomizeLayout={randomizeLayout}
          spacing={spacing}
          spacingSteps={SPACING_STEPS}
          onSpacing={changeSpacing}
          zoom={zoom}
          onZoomIn={() => zoomBy(0.15)}
          onZoomOut={() => zoomBy(-0.15)}
          onFit={() => fitView({ padding: 0.12, maxZoom: 1.5, duration: 400 })}
          mode={mode}
          onToggleTheme={toggleTheme}
          onExportJson={exportJson}
          onExportSql={exportSql}
          onExportPng={exportPng}
          onExportPdf={exportPdf}
          exporting={exporting}
          onImport={importFile}
          disabled={!!loading}
        />
        <div id="hint">
          click a table to see its records · drag tables to arrange · hold Ctrl for a names-only map · scroll to zoom · drag background or arrow keys to pan · click an FK to jump · click a referenced PK for reverse relations · press 0 to fit
        </div>
      </SplitPane>

      {connMenuAnchor && connection && (
        <ConnectionMenu
          anchor={connMenuAnchor}
          initial={connection}
          defaults={connDefaults}
          connected={connInfo}
          databaseCount={databases.length}
          onConnect={onConnect}
          onReset={onResetConnection}
          onClose={() => setConnMenuAnchor(null)}
        />
      )}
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
        <div id="loading-overlay">
          <div className="loading-card">
            <div className="loading-spinner" aria-hidden="true" />
            <div className="loading-text">{loading}</div>
          </div>
        </div>
      )}
    </div>
  );
}
