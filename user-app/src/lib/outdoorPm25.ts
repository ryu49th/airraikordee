const ESTIMATE_URL = "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=13.75&longitude=100.50&current=pm2_5";
const REFRESH_MS = 30 * 60_000;
const MAX_AGE_MS = 3 * 60 * 60_000;
const TIMEOUT_MS = 8_000;

async function fetchEstimate(): Promise<number | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(ESTIMATE_URL, {
      signal: controller.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    });
    if (!response.ok) return null;
    const body = await response.json();
    const value: unknown = body?.current?.pm2_5;
    return !controller.signal.aborted && typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function createOutdoorPm25() {
  const listeners = new Set<(value: number | null) => void>();
  let cached: { value: number; expiresAt: number } | null = null;
  let nextFetch = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const get = () => cached && Date.now() < cached.expiresAt ? cached.value : null;

  function schedule() {
    clearTimeout(timer);
    if (!listeners.size) return;
    const deadline = Math.min(nextFetch, cached?.expiresAt ?? Infinity);
    timer = setTimeout(tick, Math.max(0, deadline - Date.now()));
  }

  function tick() {
    const now = Date.now();
    if (cached && now >= cached.expiresAt) {
      cached = null;
      listeners.forEach((listener) => listener(null));
    }
    if (listeners.size && now >= nextFetch) {
      nextFetch = now + REFRESH_MS;
      void fetchEstimate().then((value) => {
        if (value === null) return;
        cached = { value, expiresAt: Date.now() + MAX_AGE_MS };
        schedule();
        listeners.forEach((listener) => listener(value));
      });
    }
    schedule();
  }

  return {
    get,
    subscribe(listener: (value: number | null) => void) {
      listeners.add(listener);
      if (listeners.size === 1) tick();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) clearTimeout(timer);
      };
    },
  };
}

export const outdoorPm25 = createOutdoorPm25();
