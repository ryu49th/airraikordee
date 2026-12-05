import { useSyncExternalStore } from "react";

// requests can fail even when the browser reports a connection
export function createOnlineStore(nav: { onLine: boolean } = navigator) {
  let failed = false, unreachable = false, browser = nav.onLine;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  return {
    get: () => browser && !failed && !unreachable,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    reportFetch(ok: boolean) { if (failed === !ok) return; failed = !ok; emit(); },
    reportProbe(ok: boolean) { if (unreachable === !ok) return; unreachable = !ok; emit(); },
    setBrowser(on: boolean) { if (on === browser && (!on || !(failed || unreachable))) return; browser = on; if (on) failed = unreachable = false; emit(); },
  };
}

// some phone browsers send no offline event, so reachability is also checked by asking the site
export const PROBE_EVERY_MS = 8000;
export function watchReachable(check: () => Promise<boolean>, report: (ok: boolean) => void, every = PROBE_EVERY_MS) {
  let running = false, stopped = false;
  const tick = async () => {
    if (running || (typeof document !== "undefined" && document.hidden)) return;
    running = true;
    const ok = await check().catch(() => false);
    running = false;
    if (!stopped) report(ok);
  };
  const timer = setInterval(tick, every);
  return () => { stopped = true; clearInterval(timer); };
}
export async function siteReachable(url: string) {
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 5000);
  try { return (await fetch(url, { method: "HEAD", cache: "no-store", signal: abort.signal })).ok; } finally { clearTimeout(timer); }
}

export const onlineStore = createOnlineStore();
if (typeof window !== "undefined") {
  window.addEventListener("online", () => onlineStore.setBrowser(true));
  window.addEventListener("offline", () => onlineStore.setBrowser(false));
}

export const reportFetch = onlineStore.reportFetch;
export const reportProbe = onlineStore.reportProbe;
export const useOnline = () => useSyncExternalStore(onlineStore.subscribe, onlineStore.get, () => true);
