import { describe, expect, it, vi } from "vitest";
import { createSettler, createSheetDrag, isSwipeDown, isSwipeUp, snapsOpen } from "./swipe";

describe("sheet gestures", () => {
  it("opens after a clear upward drag", () => {
    expect(isSwipeUp(500, 450)).toBe(true);
    expect(isSwipeUp(500, 480)).toBe(false);
    expect(isSwipeUp(500, 520)).toBe(false);
  });
  it("snaps open past a quarter of the height or on a flick, never halfway", () => {
    expect(snapsOpen(200, 600, 0.1)).toBe(true);
    expect(snapsOpen(100, 600, 0.1)).toBe(false);
    expect(snapsOpen(30, 600, 0.8)).toBe(true);
  });
  it("closes after a long drag down", () => {
    expect(isSwipeDown(100, 230)).toBe(true);
    expect(isSwipeDown(100, 150)).toBe(false);
  });
});

describe("sheet settling", () => {
  it("cancels closures independently for each sheet", () => {
    vi.useFakeTimers();
    try {
      const first = createSettler();
      const second = createSettler();
      const el = { style: {} } as HTMLElement;
      const closeFirst = vi.fn();
      const closeSecond = vi.fn();
      first.settle(el, false, closeFirst);
      second.settle(el, false, closeSecond);
      first.cancel();
      vi.advanceTimersByTime(200);
      expect(closeFirst).not.toHaveBeenCalled();
      expect(closeSecond).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("delivers the opening gesture to a sheet that mounts after pointer up", () => {
    const drag = createSheetDrag();
    const receive = vi.fn();
    drag.move(40);
    drag.finish(50, 0.2);
    drag.attach(receive);
    expect(receive).toHaveBeenCalledExactlyOnceWith(40, { distance: 50, velocity: 0.2 });
    drag.attach(null);
    drag.attach(receive);
    expect(receive).toHaveBeenCalledOnce();
  });
});
