import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchReachable } from "./online";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("reports a lost and a restored connection, and stops when asked", async () => {
  const answers = [false, true];
  const report = vi.fn();
  const stop = watchReachable(async () => { const ok = answers.shift(); if (ok === undefined) throw new Error("down"); return ok; }, report, 100);
  await vi.advanceTimersByTimeAsync(300);
  expect(report.mock.calls).toEqual([[false], [true], [false]]);
  stop();
  await vi.advanceTimersByTimeAsync(300);
  expect(report).toHaveBeenCalledTimes(3);
});
