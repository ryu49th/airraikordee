import { demoSeed, startDemo } from "./demo.js";
import { demoStore, type Store } from "./store";

export const LIFF = {
  id: import.meta.env.VITE_LIFF_ID || "2012849012-TL62vtQo",
  loginUrl: import.meta.env.VITE_LINE_LOGIN_URL || "https://asia-southeast1-airraikordee.cloudfunctions.net/lineLogin",
};

export const nowS = () => Math.floor(Date.now() / 1000);

export async function createStore(): Promise<{ store: Store; deviceId?: string }> {
  const e = import.meta.env;
  const demo = new URLSearchParams(location.search).has("demo") || !e.VITE_FIREBASE_API_KEY;
  if (!demo) {
    const { firebaseStore } = await import("./firebaseStore");
    return {
      store: firebaseStore({
        apiKey: e.VITE_FIREBASE_API_KEY, authDomain: e.VITE_FIREBASE_AUTH_DOMAIN,
        databaseURL: e.VITE_FIREBASE_DATABASE_URL, projectId: e.VITE_FIREBASE_PROJECT_ID, appId: e.VITE_FIREBASE_APP_ID,
      }, e.VITE_EMULATOR === "1"),
    };
  }
  const seed = demoSeed(nowS());
  const store = demoStore(seed);
  startDemo(store, seed.deviceId);
  return { store, deviceId: seed.deviceId };
}
