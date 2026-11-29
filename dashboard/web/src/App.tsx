import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import * as L from "./lib/logic.js";
import { LIFF, createStore, nowS } from "./lib/env";
import type { Store } from "./lib/store";
import { Provide, useAuth, useDevice, useNow, useStore } from "./lib/hooks";
import { Shell, TABS, type TabId } from "./ui/Shell";
import { Overview } from "./pages/Overview";
import { Claim, Login } from "./pages/Gate";
import { inLine, liffToken } from "./lib/liff.js";
const History = lazy(() => import("./pages/History").then((m) => ({ default: m.History })));
import { Charge } from "./pages/Charge";
import { Alerts } from "./pages/Alerts";
import { Health } from "./pages/Health";
import { Settings } from "./pages/Settings";

function useTab(): TabId {
  const get = () => (TABS.find((t) => t.id === location.hash.slice(1))?.id ?? "overview") as TabId;
  const [t, setT] = useState(get);
  useEffect(() => { const f = () => setT(get()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return t;
}

function Dash({ user, ids, onAdd }: { user: { uid: string; email: string | null }; ids: string[]; onAdd: () => void }) {
  const store = useStore();
  const tab = useTab();
  const saved = (() => { try { return localStorage.getItem("deviceId"); } catch { return null; } })();
  const [id, setId] = useState<string>(saved && ids.includes(saved) ? saved : ids[0]);
  useEffect(() => { try { localStorage.setItem("deviceId", id); } catch { /* blocked */ } }, [id]);
  const { data, error } = useDevice(id);
  const now = useNow();
  const online = data.node1 ? !L.isStale(data.node1.ts, now) : null;
  return (
    <Shell tab={tab} demo={store.demo} online={online} devices={ids} device={id} onDevice={setId}>
      {error && <p role="alert" className="mb-4 rounded-xl border border-bad/50 bg-bad/10 p-3 text-sm text-bad">อ่านข้อมูลไม่ได้ ({error}) ลองออกจากระบบแล้วเข้าใหม่</p>}
      {tab === "overview" && <Overview d={data} id={id} uid={user.uid} />}
      {tab === "history" && <Suspense fallback={<p className="text-muted">กำลังโหลด…</p>}><History d={data} id={id} /></Suspense>}
      {tab === "charge" && <Charge d={data} id={id} uid={user.uid} />}
      {tab === "alerts" && <Alerts d={data} />}
      {tab === "health" && <Health d={data} />}
      {tab === "settings" && <Settings d={data} id={id} user={user} onAdd={onAdd} />}
    </Shell>
  );
}

function Root() {
  const store = useStore();
  const auth = useAuth();
  const [ids, setIds] = useState<string[] | null>(null);
  const [adding, setAdding] = useState(false);
  const uid = auth.state === "in" ? auth.user.uid : null;
  const reload = useMemo(() => async () => {
    if (!uid) return setIds(null);
    try { setIds(Object.keys((await store.get(`users/${uid}/devices`)) || {}).sort()); } catch { setIds([]); }
  }, [store, uid]);
  useEffect(() => { reload(); }, [reload]);

  const [liffState, setLiff] = useState<"idle" | "trying" | "failed">("idle");
  const [liffErr, setLiffErr] = useState("");
  useEffect(() => {
    if (auth.state !== "out" || liffState !== "idle" || store.demo || !inLine()) return;
    setLiff("trying");
    (async () => {
      try {
        const r = await liffToken(LIFF);
        if (r) await store.signInWithToken!(r.token);
        else return;
        if (r.deviceId) try { localStorage.setItem("deviceId", r.deviceId); } catch { /* blocked */ }
      } catch (e) { setLiffErr(String((e as any)?.message ?? e)); }
      setLiff("failed");
    })();
  }, [auth.state, liffState, store]);

  if (auth.state === "loading" || (auth.state === "in" && ids === null) || (auth.state === "out" && liffState === "trying")) return <p className="p-8 text-center text-muted">กำลังโหลด…</p>;
  if (auth.state === "out") return <Login note={liffErr} />;
  if (!ids || !ids.length || adding) return <Claim uid={auth.user.uid} onCancel={ids?.length ? () => setAdding(false) : undefined} onClaimed={(id) => { try { localStorage.setItem("deviceId", id); } catch { /* */ } setAdding(false); reload(); }} />;
  return <Dash user={auth.user} ids={ids} onAdd={() => setAdding(true)} />;
}

export default function App() {
  const [store, setStore] = useState<Store | null>(null);
  useEffect(() => { createStore().then((r) => setStore(r.store)); }, []);
  void nowS;
  if (!store) return <p className="p-8 text-center text-muted">กำลังโหลด…</p>;
  return <Provide store={store}><Root /></Provide>;
}
