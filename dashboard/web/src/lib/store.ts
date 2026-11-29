
export type User = { uid: string; email: string | null };
export type Unsub = () => void;
export interface Store {
  demo: boolean;
  onAuth(cb: (u: User | null) => void): Unsub | void;
  signIn(email: string, pw: string): Promise<unknown>;
  signUp(email: string, pw: string): Promise<unknown>;
  signOut(): Promise<void> | void;
  listen(path: string, cb: (v: any) => void, onError?: (e: unknown) => void): Unsub;
  listenLast(path: string, n: number, cb: (v: any) => void, onError?: (e: unknown) => void): Unsub;
  get(path: string): Promise<any>;
  set(path: string, v: unknown): Promise<unknown>;
  update(path: string, v: Record<string, unknown>): Promise<unknown>;
  push(path: string, v: unknown): Promise<{ key: string | null }>;
  signInWithToken?(token: string): Promise<unknown>;
  serverOffsetS: number;
  _write?(path: string, v: unknown): void;
}

const parts = (p: string) => p.split("/").filter(Boolean);
const clone = (v: unknown) => (v == null ? null : JSON.parse(JSON.stringify(v)));

function readPath(tree: any, p: string) {
  let n = tree;
  for (const k of parts(p)) {
    if (n === null || typeof n !== "object" || !(k in n)) return null;
    n = n[k];
  }
  return n ?? null;
}
function writePath(tree: any, p: string, v: unknown) {
  const ks = parts(p);
  const last = ks.pop()!;
  let n = tree;
  for (const k of ks) {
    if (n[k] == null || typeof n[k] !== "object") n[k] = {};
    n = n[k];
  }
  if (v === null) delete n[last];
  else n[last] = v;
}

export function demoStore(seed: { tree: any }): Store {
  const tree = seed.tree;
  type L = { path: string; cb: (v: any) => void; last: number };
  const ls = new Set<L>();
  let pushN = 0;
  const emit = (l: L) => {
    let v = readPath(tree, l.path);
    if (l.last && v && typeof v === "object") {
      const out: any = {};
      for (const k of Object.keys(v).sort().slice(-l.last)) out[k] = v[k];
      v = out;
    }
    l.cb(clone(v));
  };
  const changed = (p: string) => ls.forEach((l) => (p.startsWith(l.path) || l.path.startsWith(p)) && emit(l));
  const add = (path: string, cb: (v: any) => void, last: number) => {
    const l = { path, cb, last };
    ls.add(l);
    setTimeout(() => emit(l), 0);
    return () => void ls.delete(l);
  };
  const user = { uid: "demo-user", email: "demo@airraikordee.example" };
  return {
    demo: true,
    serverOffsetS: 0,
    signInWithToken: async () => user,
    onAuth: (cb) => void setTimeout(() => cb(user), 0),
    signIn: async () => user,
    signUp: async () => user,
    signOut: () => alert("โหมดตัวอย่าง: ไม่มีการออกจากระบบจริง"),
    listen: (p, cb) => add(p, cb, 0),
    listenLast: (p, n, cb) => add(p, cb, n),
    get: async (p) => clone(readPath(tree, p)),
    set: async (p, v) => { writePath(tree, p, clone(v)); changed(p); },
    update: async (p, o) => { for (const k of Object.keys(o)) writePath(tree, p + "/" + k, clone(o[k])); changed(p); },
    push: async (p, v) => {
      const key = "-demo" + Date.now() + String(pushN++).padStart(3, "0");
      writePath(tree, p + "/" + key, clone(v)); changed(p);
      return { key };
    },
    _write: (p, v) => { writePath(tree, p, v); changed(p); },
  };
}
