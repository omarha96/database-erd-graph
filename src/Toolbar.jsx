import { useRef } from 'react';

const Icon = ({ d, children, style }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" style={style}>{d ? <path d={d} /> : children}</svg>
);

export default function Toolbar({
  databases, selectedDatabase, onSelectDatabase, connectionLabel, connected, onToggleConnectionMenu,
  dataOpen, onToggleData,
  groupsActive, onToggleGroupMenu, onRelayout, onRandomizeLayout,
  spacing, spacingSteps, onSpacing,
  zoom, onZoomIn, onZoomOut, onFit,
  mode, onToggleTheme,
  onExportJson, onExportSql, onExportPng, onExportPdf, exporting, onImport,
  disabled,
  showMigrationPanel, onToggleMigrationPanel,
}) {
  const fileInput = useRef(null);
  const themeTitle = mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <div id="zoom-controls" role="group" aria-label="Diagram controls">
      {/* On small screens each line is one scrollable row. */}
      <div className="tool-line">
        <div className="tool-group" role="group" aria-label="Data source">
          <button
            type="button"
            data-popover-toggle
            aria-label="Database connection"
            className={connected ? undefined : 'disconnected'}
            data-tooltip={`Connection — ${connectionLabel}`}
            onClick={(e) => { e.stopPropagation(); onToggleConnectionMenu(e.currentTarget.getBoundingClientRect()); }}
            disabled={disabled}
          >
            <Icon><rect x="3" y="4" width="18" height="6" rx="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" /><path d="M7 7h.01M7 17h.01" /></Icon>
          </button>
          <select
            id="database-select"
            aria-label="Select Postgres database"
            title="Choose which Postgres database to introspect — the schema loads automatically"
            value={selectedDatabase}
            onChange={(e) => onSelectDatabase(e.target.value)}
            disabled={disabled}
          >
            <option value="">Sample data (no database)</option>
            {databases.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <button
            type="button"
            className={dataOpen ? 'active' : undefined}
            aria-label={dataOpen ? 'Hide records' : 'Show records'}
            aria-expanded={dataOpen}
            aria-controls="data-pane"
            data-tooltip={dataOpen ? 'Hide the table records' : 'Show the records of the selected table'}
            onClick={onToggleData}
            disabled={disabled}
          >
            <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 10v10" /></Icon>
          </button>
          <button
            type="button"
            className={showMigrationPanel ? 'active' : undefined}
            aria-label="Migrations"
            aria-expanded={showMigrationPanel}
            aria-controls="migration-pane"
            data-tooltip="Migrations: generate, browse and compare the schema history (M)"
            onClick={onToggleMigrationPanel}
          >
            <Icon d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9" />
          </button>
        </div>

        <div className="tool-group" role="group" aria-label="Layout">
          <button
            type="button"
            data-popover-toggle
            className={groupsActive ? 'groups-active' : undefined}
            aria-label="Group tables"
            data-tooltip="Group tables — show or hide clusters of tightly connected tables"
            onClick={(e) => { e.stopPropagation(); onToggleGroupMenu(e.currentTarget.getBoundingClientRect()); }}
            disabled={disabled}
          >
            <Icon><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="M14 17.5h7M17.5 14v7" /></Icon>
          </button>
          <button type="button" aria-label="Auto layout" data-tooltip="Auto layout — discard dragged positions and re-arrange visible tables" onClick={onRelayout} disabled={disabled}>
            <Icon><rect x="9" y="2.5" width="6" height="5" rx="1" /><rect x="2.5" y="16.5" width="6" height="5" rx="1" /><rect x="15.5" y="16.5" width="6" height="5" rx="1" /><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5" /></Icon>
          </button>
          <button type="button" aria-label="Randomize layout" data-tooltip="Randomize layout — try another tidy arrangement" onClick={onRandomizeLayout} disabled={disabled}>
            <Icon d="M4 7h3c3.5 0 4.5 10 8 10h5M17 4l3 3-3 3M4 17h3c1.2 0 2.1-1.1 2.8-2.5M17 20l3-3-3-3" />
          </button>
        </div>

        <div className="tool-group" role="group" aria-label="Spacing">
          <button
            type="button"
            aria-label="Tighter layout"
            data-tooltip="Tighter — pull tables closer together (re-arranges the layout)"
            onClick={() => onSpacing(-1)}
            disabled={disabled || spacing === spacingSteps[0]}
          >
            <Icon d="M4 12h6M7 9l3 3-3 3M20 12h-6M17 9l-3 3 3 3M12 4v16" />
          </button>
          <span id="spacing-label" aria-live="polite" title="Layout spacing">{spacing}×</span>
          <button
            type="button"
            aria-label="Sparser layout"
            data-tooltip="Sparser — spread tables further apart (re-arranges the layout)"
            onClick={() => onSpacing(1)}
            disabled={disabled || spacing === spacingSteps[spacingSteps.length - 1]}
          >
            <Icon d="M3 12h7M6 9l-3 3 3 3M21 12h-7M18 9l3 3-3 3M12 4v16" />
          </button>
        </div>

      </div>
      <div className="tool-line">
        <div className="tool-group" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" data-tooltip="Zoom out" onClick={onZoomOut} disabled={disabled}><Icon d="M6 12h12" /></button>
          <span id="zoom-label" aria-live="polite">{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label="Zoom in" data-tooltip="Zoom in" onClick={onZoomIn} disabled={disabled}><Icon d="M12 6v12M6 12h12" /></button>
          <button type="button" aria-label="Fit and center" data-tooltip="Fit and center" onClick={onFit} disabled={disabled}>
            <Icon style={{ width: 18, height: 18 }} d="M4 10V6a2 2 0 0 1 2-2h4M4 14v4a2 2 0 0 0 2 2h4M20 10V6a2 2 0 0 0-2-2h-4M20 14v4a2 2 0 0 1-2 2h-4" />
          </button>
        </div>

        <div className="tool-group" role="group" aria-label="Appearance">
          <button type="button" aria-label={themeTitle} data-tooltip={themeTitle} onClick={onToggleTheme}>
            {mode === 'dark'
              ? <Icon><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" /></Icon>
              : <Icon d="M20 15.2A8.5 8.5 0 0 1 8.8 4 8.5 8.5 0 1 0 20 15.2Z" />}
          </button>
        </div>

        <div className="tool-group" role="group" aria-label="File">
          <button type="button" aria-label="Export diagram" data-tooltip="Export the diagram (schema + table positions) as JSON" onClick={onExportJson} disabled={disabled}>
            <Icon d="M12 4v11M8 11l4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
          </button>
          <button type="button" aria-label="Export as MySQL script" data-tooltip="Export as a .sql script importable by MySQL Workbench (Database → Reverse Engineer)" onClick={onExportSql} disabled={disabled}>
            <Icon><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v12c0 1.66 3.58 3 8 3s8-1.34 8-3V6M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" /></Icon>
          </button>
          <button type="button" aria-label="Save screenshot" data-tooltip="Save a PNG screenshot of the current view" onClick={onExportPng} disabled={disabled || exporting}>
            <Icon><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" /><circle cx="12" cy="12.5" r="3.5" /></Icon>
          </button>
          <button type="button" aria-label="Export as PDF" data-tooltip="Export the whole diagram as a PDF (vector, with selectable text)" onClick={onExportPdf} disabled={disabled || exporting}>
            <Icon><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5" /><path d="M9 17v-4h1.5a1.5 1.5 0 0 1 0 3H9M14 13v4M14 13h2M14 15h1.5" style={{ strokeWidth: 1.6 }} /></Icon>
          </button>
          <button type="button" aria-label="Import diagram" data-tooltip="Import a diagram JSON file exported from this viewer" onClick={() => fileInput.current.click()} disabled={disabled}>
            <Icon d="M12 15V4M8 8l4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onImport(f); }}
          />
        </div>
      </div>
    </div>
  );
}
