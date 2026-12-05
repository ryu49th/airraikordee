import { describe, expect, it } from "vitest";
import { isSwipeUp } from "./swipe";

describe("swipe up", () => {
  it("needs a clear upward drag", () => {
    expect(isSwipeUp(500, 450)).toBe(true);
    expect(isSwipeUp(500, 480)).toBe(false);
    expect(isSwipeUp(500, 520)).toBe(false);
  });
});

import { isSwipeDown } from "./swipe";
describe("swipe down", () => {
  it("closes only after a long drag", () => {
    expect(isSwipeDown(100, 230)).toBe(true);
    expect(isSwipeDown(100, 150)).toBe(false);
  });
});
