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
    reportProbe(ok: boolean) {
      // an answer from the site outranks an older failure or a missed online event
      if (ok ? browser && !failed && !unreachable : unreachable) return;
      if (ok) { browser = true; failed = unreachable = false; } else unreachable = true;
      emit();
    },
    setBrowser(on: boolean) { if (on === browser && (!on || !(failed || unreachable))) return; browser = on; if (on) failed = unreachable = false; emit(); },
  };
}

// some phone browsers send no offline event, so reachability is also checked by asking the site
export const PROBE_EVERY_MS = 8000;
export function watchReachable(check: () => Promise<boolean>, report: (ok: boolean) => void, every = PROBE_EVERY_MS) {
  let running = false, stopped = false, drops = 0;
  const tick = async () => {
    if (running || (typeof document !== "undefined" && document.hidden)) return;
    running = true;
    const before = drops;
    const ok = await check().catch(() => false);
    running = false;
    // an answer that left before the connection dropped says nothing about now
    if (!stopped && !(ok && before !== drops)) report(ok);
  };
  const timer = setInterval(tick, every);
  // ask at once when the browser hints at a change instead of waiting for the next turn
  const hints: [EventTarget | undefined, string][] = [[globalThis.window, "online"], [globalThis.window, "offline"], [globalThis.document, "visibilitychange"]];
  const dropped = () => { drops++; };
  globalThis.window?.addEventListener("offline", dropped);
  hints.forEach(([target, name]) => target?.addEventListener(name, tick));
  return () => { stopped = true; clearInterval(timer); globalThis.window?.removeEventListener("offline", dropped); hints.forEach(([target, name]) => target?.removeEventListener(name, tick)); };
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
