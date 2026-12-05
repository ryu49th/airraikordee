import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createOutdoorPm25 } from "./outdoorPm25";

const HALF_HOUR = 30 * 60_000;
const fetchMock = vi.fn<typeof fetch>();
const estimate = (pm25: unknown) => Response.json({ current: { time: "2026-12-05T09:00", pm2_5: pm25 } });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares the fixed request, cache, and refresh schedule across subscriptions", async () => {
  fetchMock.mockResolvedValueOnce(estimate(46.3)).mockResolvedValueOnce(estimate(0));
  const store = createOutdoorPm25();
  const first = vi.fn();
  const stop = store.subscribe(first);
  const second = vi.fn();
  const stopSecond = store.subscribe(second);
  expect(store.get()).toBeNull();
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=13.75&longitude=100.50&current=pm2_5",
    expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer" }),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(first).toHaveBeenCalledWith(46.3);
  expect(second).toHaveBeenCalledWith(46.3);
  stop();
  stopSecond();
  expect(vi.getTimerCount()).toBe(0);

  await vi.advanceTimersByTimeAsync(HALF_HOUR - 1);
  const stopAgain = store.subscribe(second);
  expect(store.get()).toBe(46.3);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(store.get()).toBe(0);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second.mock.calls).toEqual([[46.3], [0]]);
  stopAgain();
});

it("keeps the last good value through failures and expires it between polls", async () => {
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(estimate(46.3)), 100)));
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  fetchMock.mockResolvedValueOnce(estimate("46.3"));
  fetchMock.mockResolvedValueOnce(estimate(-1));
  fetchMock.mockResolvedValueOnce(new Response("bad json"));
  fetchMock.mockRejectedValue(new TypeError("offline"));
  const store = createOutdoorPm25();
  const seen = vi.fn();
  const stop = store.subscribe(seen);

  await vi.advanceTimersByTimeAsync(6 * HALF_HOUR + 99);
  expect(store.get()).toBe(46.3);
  expect(seen.mock.calls).toEqual([[46.3]]);
  expect(fetchMock).toHaveBeenCalledTimes(7);
  await vi.advanceTimersByTimeAsync(1);
  expect(store.get()).toBeNull();
  expect(seen.mock.calls).toEqual([[46.3], [null]]);
  stop();
});

it("aborts after eight seconds even when the response body is still pending", async () => {
  fetchMock.mockImplementationOnce(async (_url, options) => ({
    ok: true,
    json: () => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(options.signal?.reason));
    }),
  }) as Response).mockResolvedValueOnce(estimate(12));
  const store = createOutdoorPm25();
  const seen = vi.fn();
  const stop = store.subscribe(seen);
  const signal = fetchMock.mock.calls[0][1]?.signal;

  await vi.advanceTimersByTimeAsync(7_999);
  expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signal?.aborted).toBe(true);
  expect(store.get()).toBeNull();
  expect(seen).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(HALF_HOUR - 8_000);
  expect(seen).toHaveBeenCalledExactlyOnceWith(12);
  stop();
});
