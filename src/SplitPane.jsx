import { useLayoutEffect, useRef, useState } from 'react';

const KEY_STEP = 32;
// Pointer travel below this is a click, not a drag.
const CLICK_SLOP = 4;

/* A pane below the canvas with a draggable divider on its top edge; the
   canvas takes whatever space is left. Dragging the pane nearly shut
   closes it. While dragging, the height is written straight to the DOM so
   nothing re-renders; the result is reported once, on release.

   With `size` (a fraction of the parent's height) the pane is resizable.
   Without it the pane is as tall as its content, and only opens or closes. */
export default function SplitPane({
  id, label, open, onOpenChange, size, defaultSize, onSizeChange, minSize = 0, canvasRef, canvasMin = 120,
  hideDividerWhenClosed = false, children,
}) {
  const paneRef = useRef(null);
  const contentRef = useRef(null);
  const drag = useRef(null);
  const [contentHeight, setContentHeight] = useState(null);
  const resizable = size !== undefined;

  useLayoutEffect(() => {
    if (resizable) return undefined;
    const measure = () => setContentHeight(contentRef.current.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [resizable]);

  const heightFor = (isOpen, fraction) => {
    if (!isOpen) return '0px';
    if (resizable) return `${fraction * 100}%`;
    return contentHeight === null ? 'auto' : `${contentHeight}px`;
  };

  const parentHeight = () => {
    const parent = paneRef.current.parentElement;
    const style = getComputedStyle(parent);
    return parent.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  };
  const maxHeight = () => {
    const room = paneRef.current.offsetHeight + canvasRef.current.offsetHeight - canvasMin;
    return resizable ? Math.max(minSize, room) : contentHeight;
  };

  // The DOM is set as well as the state: if the state doesn't change (the
  // pane snaps back), React won't overwrite the height left by the drag.
  const settle = (nextOpen, px) => {
    const fraction = resizable && nextOpen && px !== undefined ? px / parentHeight() : size;
    paneRef.current.style.height = heightFor(nextOpen, fraction);
    if (resizable && fraction !== size) onSizeChange(fraction);
    if (nextOpen !== open) onOpenChange(nextOpen);
  };

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, start: paneRef.current.offsetHeight, max: maxHeight(), height: null };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const moved = d.y - e.clientY;
    if (d.height === null && Math.abs(moved) < CLICK_SLOP) return;
    d.height = Math.min(d.max, Math.max(0, d.start + moved));
    paneRef.current.classList.add('dragging');
    paneRef.current.style.height = `${d.height}px`;
  };
  const endDrag = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    paneRef.current.classList.remove('dragging');
    if (d.height === null) { if (!open && e.type === 'pointerup') settle(true); return; }
    void paneRef.current.offsetHeight; // apply the drag height first, so the snap animates from it
    const full = resizable ? minSize : contentHeight;
    if (d.height < full / 2) settle(false);
    else settle(true, Math.max(minSize, d.height));
  };

  const onKeyDown = (e) => {
    const step = { ArrowUp: KEY_STEP, ArrowDown: -KEY_STEP }[e.key];
    if (e.key === 'Enter' || e.key === ' ') settle(!open);
    else if (step && !resizable) settle(step > 0);
    else if (step) settle(true, Math.min(maxHeight(), Math.max(minSize, paneRef.current.offsetHeight + step)));
    else return;
    e.preventDefault();
    e.stopPropagation(); // the arrow keys also pan the canvas
  };

  const noDivider = hideDividerWhenClosed && !open;
  return (
    <>
      <div
        className={`split-divider${open ? '' : ' closed'}${noDivider ? ' hidden' : ''}`}
        role="separator"
        aria-orientation="horizontal"
        aria-label={`Resize ${label}`}
        aria-controls={id}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={open ? Math.round((resizable ? size : 1) * 100) : 0}
        tabIndex={noDivider ? -1 : 0}
        title={open ? `Drag to ${resizable ? 'resize' : 'hide'} the ${label}` : `Click or drag up to show the ${label}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={resizable ? () => { paneRef.current.style.height = heightFor(true, defaultSize); onSizeChange(defaultSize); } : undefined}
        onKeyDown={onKeyDown}
      />
      <div id={id} ref={paneRef} className={`split-pane${open ? '' : ' closed'}`} style={{ height: heightFor(open, size) }} inert={!open}>
        <div ref={contentRef} className="split-content" style={resizable ? { height: '100%', minHeight: minSize } : undefined}>{children}</div>
      </div>
    </>
  );
}
