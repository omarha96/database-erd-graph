import { useRef } from 'react';
import { useStore } from '@xyflow/react';
import { Icon, Toolbar, ToolbarButton, ToolbarGroup, ToolbarLine, ToolbarValue } from './ui/index.js';

export default function AppToolbar({
  sourceName, connectionLabel, connected, connectionOpen, onToggleConnection,
  dataOpen, onToggleData,
  groupsActive, onToggleGroupMenu, onRelayout, onRandomizeLayout,
  spacing, spacingSteps, onSpacing,
  onZoomIn, onZoomOut, onFit,
  mode, onToggleTheme,
  onShare, shareOpen, onExportJson, onExportSql, onExportPng, onExportPdf, exporting, onImport,
  disabled,
  showMigrationPanel, onToggleMigrationPanel,
  showTableList, onToggleTableList,
  showLogs, onToggleLogs,
}) {
  const fileInput = useRef(null);
  const themeTitle = mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <Toolbar label="Diagram controls">
      {/* On small screens each line is one scrollable row. */}
      <ToolbarLine>
        <ToolbarGroup label="Data source">
          <button
            type="button"
            id="source-button"
            className={`ui-input${connectionOpen ? ' active' : ''}${connected ? '' : ' disconnected'}`}
            aria-label={`Database: ${sourceName}`}
            aria-expanded={connectionOpen}
            aria-controls="connection-pane"
            data-tooltip={`Servers and databases — ${connectionLabel}`}
            onClick={onToggleConnection}
            disabled={disabled}
          >
            <Icon><rect x="3" y="4" width="18" height="6" rx="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" /><path d="M7 7h.01M7 17h.01" /></Icon>
            <span>{sourceName}</span>
          </button>
        </ToolbarGroup>

        <ToolbarGroup label="Views">
          <ToolbarButton
            active={showTableList}
            label="Tables list"
            aria-pressed={showTableList}
            tooltip="Tables list: browse tables and expand their fields"
            onClick={onToggleTableList}
            icon="M4 6h16M4 12h16M4 18h16"
          />
          <ToolbarButton
            active={dataOpen}
            label={dataOpen ? 'Hide records' : 'Show records'}
            aria-expanded={dataOpen}
            aria-controls="data-pane"
            tooltip={dataOpen ? 'Hide the table records' : 'Show the records of the selected table'}
            onClick={onToggleData}
            disabled={disabled}
          >
            <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 10v10" />
          </ToolbarButton>
          <ToolbarButton
            active={showMigrationPanel}
            label="Migrations"
            aria-expanded={showMigrationPanel}
            aria-controls="migration-pane"
            tooltip="Migrations: generate, browse and compare the schema history (M)"
            onClick={onToggleMigrationPanel}
            icon="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"
          />
          <ToolbarButton
            active={showLogs}
            label="Logs"
            aria-expanded={showLogs}
            aria-controls="logs-pane"
            tooltip="Logs: queries, requests and audit events, for debugging"
            onClick={onToggleLogs}
            icon="M4 5h16M4 10h10M4 15h16M4 20h8"
          />
        </ToolbarGroup>

        <ToolbarGroup label="Layout">
          <ToolbarButton
            data-popover-toggle
            active={groupsActive}
            label="Group tables"
            tooltip="Group tables — show or hide clusters of tightly connected tables"
            onClick={(e) => { e.stopPropagation(); onToggleGroupMenu(e.currentTarget.getBoundingClientRect()); }}
            disabled={disabled}
          >
            <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="M14 17.5h7M17.5 14v7" />
          </ToolbarButton>
          <ToolbarButton label="Auto layout" tooltip="Auto layout — discard dragged positions and re-arrange visible tables" onClick={onRelayout} disabled={disabled}>
            <rect x="9" y="2.5" width="6" height="5" rx="1" /><rect x="2.5" y="16.5" width="6" height="5" rx="1" /><rect x="15.5" y="16.5" width="6" height="5" rx="1" /><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5" />
          </ToolbarButton>
          <ToolbarButton label="Randomize layout" tooltip="Randomize layout — try another tidy arrangement" onClick={onRandomizeLayout} disabled={disabled} icon="M4 7h3c3.5 0 4.5 10 8 10h5M17 4l3 3-3 3M4 17h3c1.2 0 2.1-1.1 2.8-2.5M17 20l3-3-3-3" />
        </ToolbarGroup>

        <ToolbarGroup label="Spacing">
          <ToolbarButton
            label="Tighter layout"
            tooltip="Tighter — pull tables closer together (re-arranges the layout)"
            onClick={() => onSpacing(-1)}
            disabled={disabled || spacing === spacingSteps[0]}
            icon="M4 12h6M7 9l3 3-3 3M20 12h-6M17 9l-3 3 3 3M12 4v16"
          />
          <ToolbarValue title="Layout spacing">{spacing}×</ToolbarValue>
          <ToolbarButton
            label="Sparser layout"
            tooltip="Sparser — spread tables further apart (re-arranges the layout)"
            onClick={() => onSpacing(1)}
            disabled={disabled || spacing === spacingSteps[spacingSteps.length - 1]}
            icon="M3 12h7M6 9l-3 3 3 3M21 12h-7M18 9l3 3-3 3M12 4v16"
          />
        </ToolbarGroup>

      </ToolbarLine>
      <ToolbarLine>
        <ToolbarGroup label="Zoom">
          <ToolbarButton label="Zoom out" tooltip="Zoom out" onClick={onZoomOut} disabled={disabled} icon="M6 12h12" />
          <ZoomValue />
          <ToolbarButton label="Zoom in" tooltip="Zoom in" onClick={onZoomIn} disabled={disabled} icon="M12 6v12M6 12h12" />
          <ToolbarButton label="Fit and center" tooltip="Fit and center" onClick={onFit} disabled={disabled} icon="M4 10V6a2 2 0 0 1 2-2h4M4 14v4a2 2 0 0 0 2 2h4M20 10V6a2 2 0 0 0-2-2h-4M20 14v4a2 2 0 0 1-2 2h-4" />
        </ToolbarGroup>

        <ToolbarGroup label="Appearance">
          <ToolbarButton label={themeTitle} onClick={onToggleTheme}>
            {mode === 'dark'
              ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" /></>
              : <path d="M20 15.2A8.5 8.5 0 0 1 8.8 4 8.5 8.5 0 1 0 20 15.2Z" />}
          </ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup label="File">
          <ToolbarButton
            data-popover-toggle
            active={shareOpen}
            label="Share this view"
            tooltip="Share: a link that opens this exact view"
            onClick={(e) => onShare(e.currentTarget.getBoundingClientRect())}
            disabled={disabled}
            icon="M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7l1.6-1.6"
          />
          <ToolbarButton label="Export diagram" tooltip="Export the diagram (schema + table positions) as JSON" onClick={onExportJson} disabled={disabled} icon="M12 4v11M8 11l4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
          <ToolbarButton label="Export as MySQL script" tooltip="Export as a .sql script importable by MySQL Workbench (Database → Reverse Engineer)" onClick={onExportSql} disabled={disabled}>
            <ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v12c0 1.66 3.58 3 8 3s8-1.34 8-3V6M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
          </ToolbarButton>
          <ToolbarButton label="Save screenshot" tooltip="Save a PNG screenshot of the current view" onClick={onExportPng} disabled={disabled || exporting}>
            <path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" /><circle cx="12" cy="12.5" r="3.5" />
          </ToolbarButton>
          <ToolbarButton label="Export as PDF" tooltip="Export the whole diagram as a PDF (vector, with selectable text)" onClick={onExportPdf} disabled={disabled || exporting}>
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5" /><path d="M9 17v-4h1.5a1.5 1.5 0 0 1 0 3H9M14 13v4M14 13h2M14 15h1.5" style={{ strokeWidth: 1.6 }} />
          </ToolbarButton>
          <ToolbarButton label="Import diagram" tooltip="Import a diagram JSON file exported from this viewer" onClick={() => fileInput.current.click()} disabled={disabled} icon="M12 15V4M8 8l4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
          <input
            ref={fileInput}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onImport(f); }}
          />
        </ToolbarGroup>
      </ToolbarLine>
    </Toolbar>
  );
}

/* Subscribes to the zoom on its own, so a zoom frame re-renders only this. */
function ZoomValue() {
  const zoom = useStore((s) => s.transform[2]);
  return <ToolbarValue>{Math.round(zoom * 100)}%</ToolbarValue>;
}
