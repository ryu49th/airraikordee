import { useSyncExternalStore } from "react";

/** online = the browser says so and the last request did not fail on the network */
export function createOnlineStore(nav: { onLine: boolean } = navigator) {
  let failed = false, browser = nav.onLine;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  return {
    get: () => browser && !failed,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    reportFetch(ok: boolean) { if (failed === !ok) return; failed = !ok; emit(); },
    setBrowser(on: boolean) { if (on === browser && (!on || !failed)) return; browser = on; if (on) failed = false; emit(); },
  };
}

export const onlineStore = createOnlineStore();
if (typeof window !== "undefined") {
  window.addEventListener("online", () => onlineStore.setBrowser(true));
  window.addEventListener("offline", () => onlineStore.setBrowser(false));
}

export const reportFetch = onlineStore.reportFetch;
export const useOnline = () => useSyncExternalStore(onlineStore.subscribe, onlineStore.get, () => true);
