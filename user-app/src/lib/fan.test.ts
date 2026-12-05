import { expect, it } from "vitest";
import { fanRotationDurationMs } from "./fan";

it.each([null, 0, -5, NaN, Infinity])("has no rotation duration at %s", (speed) => {
  expect(fanRotationDurationMs(speed)).toBeNull();
});

it.each([
  [1, 2400],
  [20, 2400],
  [60, 1450],
  [100, 500],
  [120, 500],
])("maps a reported speed of %s%% to %s ms per turn", (speed, duration) => {
  expect(fanRotationDurationMs(speed)).toBe(duration);
});
