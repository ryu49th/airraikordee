import { useEffect, useRef } from "react";

export const SWIPE_PX = 36;
export const SNAP_RATIO = 0.25;
export const FLICK_PX_MS = 0.5;

export function isSwipeUp(startY: number, endY: number): boolean {
  return startY - endY >= SWIPE_PX;
}

export function isSwipeDown(startY: number, endY: number): boolean {
  return endY - startY >= 110;
}

export function snapsOpen(dragged: number, height: number, velocity: number): boolean {
  return velocity >= FLICK_PX_MS || dragged >= height * SNAP_RATIO;
}

export function createSettler() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  return {
    cancel,
    settle(el: HTMLElement, open: boolean, close: () => void) {
      cancel();
      el.style.transition = "transform .22s cubic-bezier(.2,.8,.2,1)";
      el.style.transform = open ? "" : "translateY(100%)";
      if (!open) timer = setTimeout(close, 200);
    },
  };
}

export function createSheetDrag() {
  let offset: number | null = null;
  let result: { distance: number; velocity: number } | null = null;
  let listener: ((offset: number, result: { distance: number; velocity: number } | null) => void) | null = null;
  const reset = () => { offset = null; result = null; };
  const publish = () => {
    if (!listener || offset === null) return;
    listener(offset, result);
    if (result) reset();
  };
  return {
    reset,
    move(distance: number) { offset = distance; publish(); },
    finish(distance: number, velocity: number) { result = { distance, velocity }; publish(); },
    attach(next: typeof listener) {
      listener = next;
      if (next) publish();
      else reset();
    },
  };
}

export function useSwipeUp(drag: ReturnType<typeof createSheetDrag> | undefined, open: (el: HTMLButtonElement) => void) {
  const pointer = useRef<{ id: number; y: number; time: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => () => { pointer.current = null; drag?.reset(); }, [drag]);
  const end = (e: React.PointerEvent<HTMLButtonElement>) => {
    const start = pointer.current;
    if (!start || start.id !== e.pointerId) return;
    pointer.current = null;
    if (!start.moved) return;
    const distance = start.y - e.clientY;
    drag?.finish(distance, distance / Math.max(1, performance.now() - start.time));
  };
  const cancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pointer.current?.id !== e.pointerId) return;
    if (pointer.current.moved) drag?.finish(0, 0);
    pointer.current = null;
  };
  return {
    onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
      if (!drag || pointer.current || e.button !== 0) return;
      suppressClick.current = false;
      pointer.current = { id: e.pointerId, y: e.clientY, time: performance.now(), moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
      const start = pointer.current;
      if (!drag || !start || start.id !== e.pointerId) return;
      if (!start.moved) {
        if (!isSwipeUp(start.y, e.clientY)) return;
        start.moved = true;
        suppressClick.current = true;
        drag.move(start.y - e.clientY);
        open(e.currentTarget);
      } else {
        drag.move(start.y - e.clientY);
      }
    },
    onPointerUp: end,
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onClickCapture(e: React.MouseEvent) {
      if (!suppressClick.current || e.detail === 0) return;
      suppressClick.current = false;
      e.stopPropagation();
      e.preventDefault();
    },
  };
}
