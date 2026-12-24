import { useRef, useEffect } from 'react';
import View, { ViewBody } from './ui/View.jsx';

/**
 * DiffView - Unified diff panel showing Git-style diff output
 * Clickable entries navigate to tables on the canvas
 */
export default function DiffView({
  diffResult,
  fromMigration,
  toMigration,
  onNavigateToTable,
  onClose,
}) {
  const contentRef = useRef(null);

  // Each comparison starts at the top.
  useEffect(() => { if (contentRef.current) contentRef.current.scrollTop = 0; }, [diffResult]);

  if (!diffResult) return null;

  const summary = getDiffSummary(diffResult);

  const counts = [
    ['added', `+${summary.tablesAdded} tables`, summary.tablesAdded],
    ['removed', `-${summary.tablesRemoved} tables`, summary.tablesRemoved],
    ['modified', `~${summary.tablesModified} tables`, summary.tablesModified],
    ['added', `+${summary.relationshipsAdded} rels`, summary.relationshipsAdded],
    ['removed', `-${summary.relationshipsRemoved} rels`, summary.relationshipsRemoved],
  ].filter(([, , count]) => count > 0);

  return (
    <View
      title="Schema diff"
      subtitle={`${fromMigration?.name} → ${toMigration?.name}`}
      actions={counts.map(([kind, text]) => (
        <span key={text} className="diff-summary-item"><span className={`diff-summary-dot ${kind}`} aria-hidden="true" />{text}</span>
      ))}
      onClose={onClose}
      closeLabel="Close diff"
      aria-label="Schema diff"
    >
      <ViewBody ref={contentRef} className="diff-lines" role="region" aria-label="Changes" tabIndex={0}>
        {renderDiffLines(diffResult, onNavigateToTable).map((line, i) => (
          <div key={i} className={`diff-line ${line.className}${line.onClick ? ' clickable' : ''}`} onClick={line.onClick}>
            {line.prefix}{line.text}
          </div>
        ))}
      </ViewBody>
    </View>
  );
}

function renderDiffLines(diffResult, navigateToTable) {
  const lines = [];

  // Header
  lines.push({ className: 'header', text: `# Schema Diff`, prefix: '' });
  lines.push({ className: 'header', text: `# Tables: +${diffResult.summary.tablesAdded} -${diffResult.summary.tablesRemoved} ~${diffResult.summary.tablesModified}`, prefix: '' });
  lines.push({ className: 'header', text: `# Relationships: +${diffResult.summary.relationshipsAdded} -${diffResult.summary.relationshipsRemoved} ~${diffResult.summary.relationshipsModified}`, prefix: '' });
  lines.push({ className: 'context', text: '', prefix: '' });

  // Table diffs
  for (const t of diffResult.tables) {
    if (t.type === 'added') {
      lines.push({ className: 'added', text: `Table ${t.table.name} (added)`, prefix: '+ ', onClick: () => navigateToTable(t.table.name) });
      for (const col of t.table.columns) {
        lines.push({ className: 'added', text: `  ${col.type} ${col.name}${col.pk ? ' PK' : ''}${col.fk ? ' FK' : ''}`, prefix: '+ ', onClick: () => navigateToTable(t.table.name, col.name) });
      }
      lines.push({ className: 'context', text: '', prefix: '' });
    } else if (t.type === 'removed') {
      lines.push({ className: 'removed', text: `Table ${t.table.name} (removed)`, prefix: '- ', onClick: () => navigateToTable(t.table.name) });
      for (const col of t.table.columns) {
        lines.push({ className: 'removed', text: `  ${col.type} ${col.name}${col.pk ? ' PK' : ''}${col.fk ? ' FK' : ''}`, prefix: '- ', onClick: () => navigateToTable(t.table.name, col.name) });
      }
      lines.push({ className: 'context', text: '', prefix: '' });
    } else if (t.type === 'modified') {
      lines.push({ className: 'modified', text: `Table ${t.tableName} (modified)`, prefix: '~ ', onClick: () => navigateToTable(t.tableName) });
      for (const col of t.added) {
        lines.push({ className: 'added', text: `  ${col.type} ${col.name}${col.pk ? ' PK' : ''}${col.fk ? ' FK' : ''}`, prefix: '+ ', onClick: () => navigateToTable(t.tableName, col.name) });
      }
      for (const col of t.removed) {
        lines.push({ className: 'removed', text: `  ${col.type} ${col.name}${col.pk ? ' PK' : ''}${col.fk ? ' FK' : ''}`, prefix: '- ', onClick: () => navigateToTable(t.tableName, col.name) });
      }
      for (const col of t.modified) {
        const changes = [];
        if (col.from.type !== col.to.type) changes.push(`type: ${col.from.type} → ${col.to.type}`);
        if (col.from.pk !== col.to.pk) changes.push(`PK: ${col.from.pk} → ${col.to.pk}`);
        if (col.from.fk !== col.to.fk) changes.push(`FK: ${col.from.fk} → ${col.to.fk}`);
        if (JSON.stringify(col.from.ref) !== JSON.stringify(col.to.ref)) changes.push(`ref: ${JSON.stringify(col.from.ref)} → ${JSON.stringify(col.to.ref)}`);
        lines.push({ className: 'modified', text: `  ${col.columnName}: ${changes.join(', ')}`, prefix: '~ ', onClick: () => navigateToTable(t.tableName, col.columnName) });
      }
      lines.push({ className: 'context', text: '', prefix: '' });
    }
  }

  // Relationship diffs
  if (diffResult.relationships.added.length > 0) {
    lines.push({ className: 'header', text: '# Relationships added:', prefix: '' });
    for (const r of diffResult.relationships.added) {
      lines.push({ className: 'added', text: `  ${r.source}.${r.sourceColumn} → ${r.target}.${r.targetColumn}`, prefix: '+ ', onClick: () => navigateToTable(r.source) });
    }
    lines.push({ className: 'context', text: '', prefix: '' });
  }
  if (diffResult.relationships.removed.length > 0) {
    lines.push({ className: 'header', text: '# Relationships removed:', prefix: '' });
    for (const r of diffResult.relationships.removed) {
      lines.push({ className: 'removed', text: `  ${r.source}.${r.sourceColumn} → ${r.target}.${r.targetColumn}`, prefix: '- ', onClick: () => navigateToTable(r.source) });
    }
    lines.push({ className: 'context', text: '', prefix: '' });
  }
  if (diffResult.relationships.modified.length > 0) {
    lines.push({ className: 'header', text: '# Relationships modified:', prefix: '' });
    for (const r of diffResult.relationships.modified) {
      lines.push({ className: 'modified', text: `  ${r.from.source}.${r.from.sourceColumn} → ${r.from.target}.${r.from.targetColumn}`, prefix: '~ ' });
      lines.push({ className: 'modified', text: `    to ${r.to.source}.${r.to.sourceColumn} → ${r.to.target}.${r.to.targetColumn}`, prefix: '  ' });
    }
    lines.push({ className: 'context', text: '', prefix: '' });
  }

  return lines;
}

function getDiffSummary(diffResult) {
  return {
    tablesAdded: diffResult.summary.tablesAdded,
    tablesRemoved: diffResult.summary.tablesRemoved,
    tablesModified: diffResult.summary.tablesModified,
    relationshipsAdded: diffResult.summary.relationshipsAdded,
    relationshipsRemoved: diffResult.summary.relationshipsRemoved,
    relationshipsModified: diffResult.summary.relationshipsModified,
  };
}
