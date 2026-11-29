import { useEffect, useMemo, useState } from "react";
import * as L from "./lib/logic.js";
import { createStore, nowS } from "./lib/env";
import { Provide, useAuth, useDevice, useNow, useStore } from "./lib/hooks";
import { Shell, TABS, type TabId } from "./ui/Shell";
import { Overview } from "./pages/Overview";
import { Claim, Login } from "./pages/Gate";
import { History } from "./pages/History";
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
      {tab === "history" && <History d={data} id={id} />}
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

  if (auth.state === "loading" || (auth.state === "in" && ids === null)) return <p className="p-8 text-center text-muted">กำลังโหลด…</p>;
  if (auth.state === "out") return <Login />;
  if (!ids || !ids.length || adding) return <Claim uid={auth.user.uid} onCancel={ids?.length ? () => setAdding(false) : undefined} onClaimed={(id) => { try { localStorage.setItem("deviceId", id); } catch { /* */ } setAdding(false); reload(); }} />;
  return <Dash user={auth.user} ids={ids} onAdd={() => setAdding(true)} />;
}

export default function App() {
  const { store } = useMemo(createStore, []);
  void nowS;
  return <Provide store={store}><Root /></Provide>;
}
