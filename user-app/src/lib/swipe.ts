export const SWIPE_PX = 36;
export const SNAP_RATIO = 0.25;
export const FLICK_PX_MS = 0.5;

export function isSwipeUp(startY: number, endY: number): boolean {
  return startY - endY >= SWIPE_PX;
}

export function isSwipeDown(startY: number, endY: number): boolean {
  return endY - startY >= 110;
}

/** A sheet snaps open or closed: past a quarter of its height or a quick flick, never halfway. */
export function snapsOpen(dragged: number, height: number, velocity: number): boolean {
  return velocity >= FLICK_PX_MS || dragged >= height * SNAP_RATIO;
}

/** Lets a drag that starts outside the sheet (on the details handle) move the sheet that mounts a moment later. */
export const sheetCtl: { el: HTMLElement | null; dragging: boolean; dy: number; close: (() => void) | null } = {
  el: null, dragging: false, dy: 0, close: null,
};

const SLIDE = "transform .22s cubic-bezier(.2,.8,.2,1)";

export function applyDrag(dy: number) {
  sheetCtl.dy = dy;
  const el = sheetCtl.el;
  if (!el) return;
  el.style.transition = "none";
  el.style.transform = `translateY(${Math.max(0, el.offsetHeight - dy)}px)`;
}

export function settle(open: boolean) {
  const el = sheetCtl.el;
  sheetCtl.dragging = false;
  if (!el) return;
  el.style.transition = SLIDE;
  el.style.transform = open ? "" : "translateY(100%)";
  if (!open) window.setTimeout(() => sheetCtl.close?.(), 200);
}

/** Pointer handlers for the details handle: the sheet follows the finger up, then snaps. A tap still clicks. */
export function swipeUp(open: (el: HTMLButtonElement) => void) {
  let startY: number | null = null;
  let t0 = 0;
  let moved = false;
  const end = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (startY === null) return;
    const dy = startY - e.clientY, h = sheetCtl.el?.offsetHeight ?? 600;
    const v = dy / Math.max(1, performance.now() - t0);
    startY = null;
    if (moved) settle(snapsOpen(dy, h, v));
  };
  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { startY = e.clientY; t0 = performance.now(); moved = false; },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (startY === null) return;
      if (!moved) {
        if (!isSwipeUp(startY, e.clientY)) return;
        moved = true; sheetCtl.dragging = true; sheetCtl.dy = 0; open(e.currentTarget);
      }
      applyDrag(startY - e.clientY);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onClickCapture: (e: React.MouseEvent) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } },
  };
}
