import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandAck, createDelayed, createSlow, staleAge, withTimeout, type Wait } from "./loading";
import { createOnlineStore } from "./online";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("createDelayed", () => {
  it("shows nothing for a request that ends under 300 ms", () => {
    const seen: boolean[] = [];
    const d = createDelayed((v) => seen.push(v));
    d.set(true);
    vi.advanceTimersByTime(299);
    d.set(false);
    vi.advanceTimersByTime(2000);
    expect(seen).toEqual([]);
  });
  it("shows at 300 ms and then stays for at least 400 ms", () => {
    const seen: boolean[] = [];
    const d = createDelayed((v) => seen.push(v));
    d.set(true);
    vi.advanceTimersByTime(300);
    expect(seen).toEqual([true]);
    vi.advanceTimersByTime(100);
    d.set(false);
    vi.advanceTimersByTime(299);
    expect(seen).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual([true, false]);
  });
  it("hides at once when it has already been visible for 400 ms", () => {
    const seen: boolean[] = [];
    const d = createDelayed((v) => seen.push(v));
    d.set(true);
    vi.advanceTimersByTime(800);
    d.set(false);
    vi.advanceTimersByTime(0);
    expect(seen).toEqual([true, false]);
  });
  it("does not flash off when a new wait starts during the minimum", () => {
    const seen: boolean[] = [];
    const d = createDelayed((v) => seen.push(v));
    d.set(true);
    vi.advanceTimersByTime(300);
    d.set(false);
    vi.advanceTimersByTime(100);
    d.set(true);
    vi.advanceTimersByTime(5000);
    expect(seen).toEqual([true]);
  });
});

describe("createSlow", () => {
  it("goes fast, slow at 4 s, long at 10 s, and resets when done", () => {
    const seen: Wait[] = [];
    const s = createSlow((w) => seen.push(w));
    s.set(true);
    vi.advanceTimersByTime(3999);
    expect(seen.at(-1)).toBe("fast");
    vi.advanceTimersByTime(1);
    expect(seen.at(-1)).toBe("slow");
    vi.advanceTimersByTime(6000);
    expect(seen.at(-1)).toBe("long");
    s.set(false);
    expect(seen.at(-1)).toBe("fast");
    vi.advanceTimersByTime(20000);
    expect(seen.at(-1)).toBe("fast");
  });
});

describe("withTimeout", () => {
  it("rejects when the request never answers", async () => {
    const p = withTimeout(new Promise(() => {}), 20000);
    const done = expect(p).rejects.toThrow("timeout");
    vi.advanceTimersByTime(20000);
    await done;
  });
  it("passes a fast answer through", async () => {
    await expect(withTimeout(Promise.resolve(7), 1000)).resolves.toBe(7);
  });
});

describe("commandAck", () => {
  it("waits, confirms from the device report, and goes silent after 60 s", () => {
    expect(commandAck(0, 59999, false)).toBe("waiting");
    expect(commandAck(0, 60000, false)).toBe("silent");
    expect(commandAck(0, 5000, true)).toBe("confirmed");
    expect(commandAck(0, 90000, true)).toBe("confirmed");
  });
});

describe("staleAge", () => {
  it("says how old kept data is in plain Thai", () => {
    expect(staleAge(100, 130)).toBe("เมื่อสักครู่");
    expect(staleAge(0, 180)).toBe("3 นาทีก่อน");
    expect(staleAge(0, 7300)).toBe("2 ชม.ก่อน");
  });
});

describe("online store", () => {
  it("is offline when the browser says so or a request failed, and recovers on success", () => {
    const nav = { onLine: true };
    const o = createOnlineStore(nav);
    let n = 0;
    o.subscribe(() => n++);
    expect(o.get()).toBe(true);
    o.reportFetch(false);
    expect(o.get()).toBe(false);
    o.reportFetch(true);
    expect(o.get()).toBe(true);
    o.setBrowser(false);
    expect(o.get()).toBe(false);
    o.reportFetch(true);
    expect(o.get()).toBe(false);
    o.setBrowser(true);
    expect(o.get()).toBe(true);
    expect(n).toBe(4);
  });
});
