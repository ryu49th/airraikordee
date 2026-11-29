import { demoSeed, startDemo } from "./demo.js";
import { demoStore, firebaseStore, type Store } from "./store";

export const nowS = () => Math.floor(Date.now() / 1000);

export function createStore(): { store: Store; deviceId?: string } {
  const e = import.meta.env;
  const demo = new URLSearchParams(location.search).has("demo") || !e.VITE_FIREBASE_API_KEY;
  if (!demo) {
    return {
      store: firebaseStore({
        apiKey: e.VITE_FIREBASE_API_KEY, authDomain: e.VITE_FIREBASE_AUTH_DOMAIN,
        databaseURL: e.VITE_FIREBASE_DATABASE_URL, projectId: e.VITE_FIREBASE_PROJECT_ID, appId: e.VITE_FIREBASE_APP_ID,
      }),
    };
  }
  const seed = demoSeed(nowS());
  const store = demoStore(seed);
  startDemo(store, seed.deviceId);
  return { store, deviceId: seed.deviceId };
}
