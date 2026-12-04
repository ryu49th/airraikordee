import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signInWithCustomToken, signOut, connectAuthEmulator } from "firebase/auth";
import { getDatabase, ref, onValue, query, limitToLast, get, set, update, push, connectDatabaseEmulator } from "firebase/database";
import type { Store } from "./store";

export function firebaseStore(config: object, emulator = false): Store {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getDatabase(app);
  if (emulator) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectDatabaseEmulator(db, "127.0.0.1", 9000);
  }
  const r = (p: string) => ref(db, p);
  const store: Store = {
    demo: false,
    serverOffsetS: 0,
    signInWithToken: (t) => signInWithCustomToken(auth, t),
    onAuth: (cb) => onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: u.email } : null)),
    signIn: (e, p) => signInWithEmailAndPassword(auth, e, p),
    signUp: (e, p) => createUserWithEmailAndPassword(auth, e, p),
    signOut: () => signOut(auth),
    listen: (p, cb, err) => onValue(r(p), (s) => cb(s.val()), err),
    listenLast: (p, n, cb, err) => onValue(query(r(p), limitToLast(n)), (s) => cb(s.val()), err),
    get: async (p) => (await get(r(p))).val(),
    set: (p, v) => set(r(p), v),
    update: (p, v) => update(r(p), v),
    push: async (p, v) => ({ key: (await push(r(p), v)).key }),
  };
  onValue(r(".info/serverTimeOffset"), (s) => { store.serverOffsetS = Math.round((s.val() || 0) / 1000); });
  return store;
}

