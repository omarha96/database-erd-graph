import { memo, useContext } from 'react';
import { Handle, Position } from '@xyflow/react';
import { useHighlight, setHoveredRow } from './highlightStore.js';
import { ErdActions } from './ErdActions.js';
import { displayName } from './previewFont.js';

/* One database table. Edges are drawn by RelationEdge, which anchors to
   individual rows using the fixed row height from model.js, so the two
   handles here only exist to satisfy React Flow and are invisible. */
function TableNode({ data, selected }) {
  const { table, width, referencedColumns, neighbors, diffStatus, diffColumns } = data;
  const actions = useContext(ErdActions);
  // Some other, unconnected table is hovered (only shown in the Ctrl preview).
  const unrelated = useHighlight((s) => !!s.hovered && s.hovered !== table.name && !neighbors.has(s.hovered));
  // Column hovered here or in the tables list.
  const hoveredCol = useHighlight((s) => (s.hoveredRow?.startsWith(`${table.name}\u0000`) ? s.hoveredRow.slice(table.name.length + 1) : null));
  const flash = useHighlight((s) => (s.flash?.table === table.name ? s.flash.column ?? '' : null));

  // Build table className with diff status
  const tableClassName = [
    'erd-table',
    selected ? 'selected' : '',
    flash !== null ? 'flash' : '',
    unrelated ? 'unrelated' : '',
    diffStatus ? `diff-${diffStatus}` : '',
  ].filter(Boolean).join(' ');

  // Build diff tooltip for table header
  const diffTableTooltip = diffStatus
    ? `Table ${diffStatus === 'added' ? 'added' : diffStatus === 'removed' ? 'removed' : 'modified'}`
    : undefined;

  return (
    <div
      className={tableClassName}
      style={{ width }}
      title={diffTableTooltip || table.name}
    >
      <Handle type="target" position={Position.Left} className="erd-handle" isConnectable={false} />
      <Handle type="source" position={Position.Right} className="erd-handle" isConnectable={false} />
      <div className="erd-table-header" title={diffTableTooltip || table.name}>{table.name}</div>
      <div className="erd-table-preview" aria-hidden="true"><span>{displayName(table.name)}</span></div>
      {table.columns.map((col) => {
        const fkLink = !!col.ref;
        const pkLink = col.pk && referencedColumns.has(col.name);
        const colDiffStatus = diffColumns?.[col.name];
        const onActivate = fkLink
          ? (e) => { e.stopPropagation(); actions.goToTable(col.ref.table, col.ref.column); }
          : pkLink
            ? (e) => { e.stopPropagation(); actions.showReferences(e.currentTarget, table.name, col.name); }
            : undefined;

        // Build row className with diff status
        const rowClassName = [
          'erd-row',
          flash === col.name ? 'flash' : '',
          hoveredCol === col.name ? 'linked-hover' : '',
          fkLink ? 'fk-link' : '',
          pkLink ? 'pk-link' : '',
          colDiffStatus ? `diff-${colDiffStatus}` : '',
        ].filter(Boolean).join(' ');

        // Build diff tooltip for row
        const diffRowTooltip = colDiffStatus
          ? `Column ${colDiffStatus}`
          : fkLink ? `${col.name} → ${col.ref.table}.${col.ref.column}`
          : pkLink ? `Show tables referencing ${table.name}.${col.name}`
          : undefined;

        return (
          <div
            key={col.name}
            className={rowClassName}
            onClick={onActivate}
            onMouseEnter={() => setHoveredRow(table.name, col.name)}
            onMouseLeave={() => setHoveredRow(null)}
            onKeyDown={onActivate && ((e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(e); } })}
            tabIndex={onActivate ? 0 : undefined}
            role={onActivate ? 'button' : undefined}
            title={diffRowTooltip}
          >
            <span className="erd-col-type">{col.type}</span>
            <span className="erd-col-name">{col.name}</span>
            <span className="erd-col-keys">
              {col.pk && <span className="key pk">PK</span>}
              {col.fk && <span className="key fk">FK</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default memo(TableNode);
