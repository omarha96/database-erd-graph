import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import SplitPane from './SplitPane.jsx';

/* True while the window is narrower than `width` px. */
export function useCompact(width) {
  const query = `(max-width: ${width}px)`;
  const subscribe = useCallback((onChange) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

function readSizes(storageKey) {
  try { return JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { return {}; }
}
const isFraction = (n) => typeof n === 'number' && n > 0 && n < 1;

/* The whole window: a main view, resizable panes around it, and a toolbar
   that stays in place below. It knows nothing about what they contain.

   panes: [{
     id, label,          identify the pane; the label names its separator
     side,               "left", "right" or "bottom"
     open, onOpenChange, dragging a pane shut calls onOpenChange(false)
     defaultSize,        fraction of the workspace, e.g. 0.3
     compactSize,        the same on small screens, where side panes stack below
     minSize,            px
     content,            usually a <View>; stays mounted while closed
   }]
   Sizes the user sets are remembered under `storageKey`. */
export default function Workspace({
  main, panes = [], toolbar, footer, storageKey, compactBelow = 760, minMainWidth = 280, minMainHeight = 120, children,
}) {
  const compact = useCompact(compactBelow);
  const mainRef = useRef(null);
  const rowRef = useRef(null);
  const [sizes, setSizes] = useState(() => (storageKey ? readSizes(storageKey) : {}));
  useEffect(() => {
    if (!storageKey) return;
    try { localStorage.setItem(storageKey, JSON.stringify(sizes)); } catch { /* storage blocked: not remembered */ }
  }, [storageKey, sizes]);

  const sidePanes = panes.filter((p) => p.side !== 'bottom');
  // Stacked side panes need room in the main row too.
  const rowMin = minMainHeight * (1 + (compact ? sidePanes.filter((p) => p.open).length : 0));

  const renderPane = ({ side, defaultSize = 0.3, compactSize = 0.5, minSize = 150, content, ...pane }) => {
    const isSide = side !== 'bottom';
    const stacked = isSide && compact;
    const key = stacked ? `${pane.id}:compact` : pane.id;
    const initial = stacked ? compactSize : defaultSize;
    return (
      <SplitPane
        key={pane.id}
        {...pane}
        side={stacked ? 'bottom' : side}
        size={isFraction(sizes[key]) ? sizes[key] : initial}
        defaultSize={initial}
        onSizeChange={(size) => setSizes((s) => ({ ...s, [key]: size }))}
        minSize={minSize}
        mainRef={isSide ? mainRef : rowRef}
        mainMin={!isSide ? rowMin : compact ? minMainHeight : minMainWidth}
      >
        {content}
      </SplitPane>
    );
  };

  // One keyed list, so nothing remounts when the panes change places.
  const before = compact ? [] : sidePanes.filter((p) => p.side === 'left');
  const after = sidePanes.filter((p) => !before.includes(p));
  return (
    <div className={`ui-workspace${compact ? ' compact' : ''}`}>
      <div className="ui-workspace-views">
        <div className="ui-workspace-row" ref={rowRef} style={{ minHeight: `min(${rowMin}px, 45%)` }}>
          {[
            ...before.map(renderPane),
            <div key="ui-main" className="ui-workspace-main" ref={mainRef} style={{ minHeight: `min(${minMainHeight}px, 100%)` }}>{main}</div>,
            ...after.map(renderPane),
          ]}
        </div>
        {panes.filter((p) => p.side === 'bottom').map(renderPane)}
      </div>
      {toolbar}
      {footer && <div className="ui-workspace-footer">{footer}</div>}
      {children}
    </div>
  );
}
