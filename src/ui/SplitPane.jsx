import { useLayoutEffect, useRef } from 'react';

const KEY_STEP = 32;
// A little longer than the CSS transition: when a pane has settled.
export const PANE_ANIMATION_MS = 260;

/* A resizable pane next to the main view, with a draggable divider on the
   edge between them; the main view takes whatever space is left. Dragging
   the pane nearly shut closes it. While dragging, the size is written
   straight to the DOM so nothing re-renders; the result is reported once,
   on release.

   `side` is where the pane sits: "left", "right" or "bottom"; a left pane
   is rendered before the main view, the others after it. `size` is a fraction of the
   parent's size on that axis. `mainRef` is the view that gives up the
   space and `mainMin` the pixels it keeps. */
export default function SplitPane({
  id, label, side = 'bottom', open, onOpenChange, size, defaultSize, onSizeChange, minSize, mainRef, mainMin, children,
}) {
  const paneRef = useRef(null);
  const drag = useRef(null);
  const mounted = useRef(false);
  const row = side !== 'bottom';
  const direction = row ? 'row' : 'column';
  const grow = side === 'left' ? 1 : -1; // pointer direction that enlarges the pane
  const dimension = row ? 'width' : 'height';
  const pointer = (e) => (row ? e.clientX : e.clientY);
  const sizeOf = (el) => (row ? el.offsetWidth : el.offsetHeight);
  const cssSize = (isOpen, fraction) => (isOpen ? `max(${fraction * 100}%, ${minSize}px)` : '0px');
  // The size the content keeps while the pane animates or is shut.
  // Capped at the room the main view leaves, so on a small window the
  // content shrinks with the pane instead of being clipped.
  const unit = row ? 'cqw' : 'cqh';
  const target = `min(max(${size * 100}${unit}, ${minSize}px), 100${unit} - ${mainMin}px)`;

  // Pane state lives in classes, not React state, so opening re-renders
  // nothing: "settled" once fully open, "shut" once fully closed.
  useLayoutEffect(() => {
    const el = paneRef.current;
    const still = parseFloat(getComputedStyle(el).transitionDuration) === 0;
    const finish = () => { el.classList.toggle('settled', open); el.classList.toggle('shut', !open); };
    el.classList.remove('settled', 'shut');
    if (still || !mounted.current) { mounted.current = true; finish(); return undefined; }
    const onEnd = (e) => { if (e.target === el && e.propertyName === dimension) finish(); };
    el.addEventListener('transitionend', onEnd);
    const timer = setTimeout(finish, PANE_ANIMATION_MS + 100); // transition interrupted or skipped
    return () => { el.removeEventListener('transitionend', onEnd); clearTimeout(timer); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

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
    d.px = Math.min(d.max, Math.max(0, d.start + grow * (pointer(e) - d.from)));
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
    const step = (row ? { ArrowLeft: -grow * KEY_STEP, ArrowRight: grow * KEY_STEP } : { ArrowUp: KEY_STEP, ArrowDown: -KEY_STEP })[e.key];
    if (e.key === 'Enter') settle(false);
    else if (step) settleAt(sizeOf(paneRef.current) + step);
    else return;
    e.preventDefault();
    e.stopPropagation(); // the arrow keys also pan the canvas
  };

  const divider = (
    <div
      key="divider"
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
  );
  const pane = (
    <div key="pane" id={id} ref={paneRef} className={`ui-split-pane ${direction} ${side}`} style={{ [dimension]: cssSize(open, size), '--pane-target': target }} inert={!open}>
      <div className="ui-split-content">{children}</div>
    </div>
  );
  return side === 'left' ? [pane, divider] : [divider, pane];
}
