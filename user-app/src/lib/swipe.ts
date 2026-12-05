export const SWIPE_PX = 36;

export function isSwipeUp(startY: number, endY: number): boolean {
  return startY - endY >= SWIPE_PX;
}

/** Pointer handlers for an element that opens a panel when dragged up. The click that follows a drag is swallowed. */
export function swipeUp(open: (el: HTMLButtonElement) => void) {
  let startY: number | null = null;
  let swiped = false;
  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { startY = e.clientY; swiped = false; },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (startY !== null && !swiped && isSwipeUp(startY, e.clientY)) { swiped = true; startY = null; open(e.currentTarget); }
    },
    onPointerUp: () => { startY = null; },
    onPointerCancel: () => { startY = null; },
    onClickCapture: (e: React.MouseEvent) => { if (swiped) { e.stopPropagation(); e.preventDefault(); swiped = false; } },
  };
}

export function isSwipeDown(startY: number, endY: number): boolean {
  return endY - startY >= 110;
}
