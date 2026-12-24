import { useRef } from 'react';

const KEY_STEP = 32;

/* A resizable pane after the main view, with a draggable divider on the
   edge between them; the main view takes whatever space is left. Dragging
   the pane nearly shut closes it. While dragging, the size is written
   straight to the DOM so nothing re-renders; the result is reported once,
   on release.

   `direction` is the axis the panes are stacked along: "column" (pane
   below) or "row" (pane to the right). `size` is a fraction of the
   parent's size on that axis. `mainRef` is the view that gives up the
   space and `mainMin` the pixels it keeps. */
export default function SplitPane({
  id, label, direction = 'column', open, onOpenChange, size, defaultSize, onSizeChange, minSize, mainRef, mainMin, children,
}) {
  const paneRef = useRef(null);
  const drag = useRef(null);
  const row = direction === 'row';
  const dimension = row ? 'width' : 'height';
  const pointer = (e) => (row ? e.clientX : e.clientY);
  const sizeOf = (el) => (row ? el.offsetWidth : el.offsetHeight);
  const cssSize = (isOpen, fraction) => (isOpen ? `max(${fraction * 100}%, ${minSize}px)` : '0px');
  const clamp = (px) => Math.max(minSize, Math.min(px, sizeOf(paneRef.current) + sizeOf(mainRef.current) - mainMin));

  // The DOM is set as well as the state: if the state doesn't change (the
  // pane snaps back), React won't overwrite the size left by the drag.
  const settle = (nextOpen, fraction = size) => {
    paneRef.current.style[dimension] = cssSize(nextOpen, fraction);
    if (fraction !== size) onSizeChange(fraction);
    if (nextOpen !== open) onOpenChange(nextOpen);
  };
  const settleAt = (px) => settle(true, clamp(px) / sizeOf(paneRef.current.parentElement));

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = sizeOf(paneRef.current);
    drag.current = { from: pointer(e), start, max: clamp(Infinity), px: null };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d || (d.px === null && pointer(e) === d.from)) return;
    d.px = Math.min(d.max, Math.max(0, d.start + d.from - pointer(e)));
    paneRef.current.classList.add('dragging');
    paneRef.current.style[dimension] = `${d.px}px`;
  };
  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.px === null) return;
    paneRef.current.classList.remove('dragging');
    void paneRef.current.offsetHeight; // apply the dragged size first, so the snap animates from it
    if (d.px < minSize / 2) settle(false);
    else settleAt(d.px);
  };

  const onKeyDown = (e) => {
    const step = (row ? { ArrowLeft: KEY_STEP, ArrowRight: -KEY_STEP } : { ArrowUp: KEY_STEP, ArrowDown: -KEY_STEP })[e.key];
    if (e.key === 'Enter') settle(false);
    else if (step) settleAt(sizeOf(paneRef.current) + step);
    else return;
    e.preventDefault();
    e.stopPropagation(); // the arrow keys also pan the canvas
  };

  return (
    <>
      <div
        className={`ui-split-divider ${direction}${open ? '' : ' hidden'}`}
        role="separator"
        aria-orientation={row ? 'vertical' : 'horizontal'}
        aria-label={`Resize ${label}`}
        aria-controls={id}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={open ? Math.round(size * 100) : 0}
        tabIndex={open ? 0 : -1}
        title={`Drag to resize the ${label}, double-click to reset`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => settle(true, defaultSize)}
        onKeyDown={onKeyDown}
      />
      <div id={id} ref={paneRef} className={`ui-split-pane ${direction}`} style={{ [dimension]: cssSize(open, size) }} inert={!open}>
        <div className="ui-split-content" style={row ? { minWidth: minSize } : { minHeight: minSize }}>{children}</div>
      </div>
    </>
  );
}
