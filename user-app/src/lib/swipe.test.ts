import { describe, expect, it } from "vitest";
import { isSwipeDown, isSwipeUp, snapsOpen } from "./swipe";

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
