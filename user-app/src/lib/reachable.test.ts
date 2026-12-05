import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createOnlineStore, watchReachable } from "./online";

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

it("shows and clears the banner without any browser event or user action", async () => {
  const store = createOnlineStore({ onLine: true });
  const seen: boolean[] = [];
  store.subscribe(() => seen.push(store.get()));
  let up = true;
  const stop = watchReachable(async () => up, store.reportProbe, 100);
  up = false;
  await vi.advanceTimersByTimeAsync(100);
  store.reportFetch(false);
  expect(store.get()).toBe(false);
  up = true;
  await vi.advanceTimersByTimeAsync(100);
  expect(store.get()).toBe(true);
  expect(seen).toEqual([false, false, true]);
  stop();
});

it("clears a browser offline state when the online event never comes", async () => {
  const store = createOnlineStore({ onLine: true });
  store.setBrowser(false);
  const stop = watchReachable(async () => true, store.reportProbe, 100);
  await vi.advanceTimersByTimeAsync(100);
  expect(store.get()).toBe(true);
  stop();
});

it("ignores a good answer that was asked for before the connection dropped", async () => {
  const win = new EventTarget();
  vi.stubGlobal("window", win);
  let answer = (_: boolean) => {};
  const report = vi.fn();
  const stop = watchReachable(() => new Promise<boolean>((r) => { answer = r; }), report, 100);
  await vi.advanceTimersByTimeAsync(100);
  win.dispatchEvent(new Event("offline"));
  answer(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(report).not.toHaveBeenCalled();
  stop();
  vi.unstubAllGlobals();
});
