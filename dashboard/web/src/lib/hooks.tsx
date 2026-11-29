import { createContext, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import type { Store, User } from "./store";
import { emptyData, type DeviceData } from "./types";
import { nowS } from "./env";
import { HISTORY_FALLBACK, HISTORY_LIMITS, HISTORY_SERIES } from "./logic.js";

export const StoreCtx = createContext<Store>(null as unknown as Store);
export const useStore = () => useContext(StoreCtx);

export type Range = "1h" | "24h" | "7d";

export function useNow(): number {
  const [n, setN] = useState(nowS());
  useEffect(() => { const t = setInterval(() => setN(nowS()), 1000); return () => clearInterval(t); }, []);
  return n;
}

export type Auth = { state: "loading" } | { state: "out" } | { state: "in"; user: User };
export function useAuth(): Auth {
  const store = useStore();
  const [a, setA] = useState<Auth>({ state: "loading" });
  useEffect(() => {
    const off = store.onAuth((u) => setA(u ? { state: "in", user: u } : { state: "out" }));
    return () => { if (typeof off === "function") off(); };
  }, [store]);
  return a;
}

export function useDevice(id: string | null) {
  const store = useStore();
  const [data, patch] = useReducer((s: DeviceData, p: Partial<DeviceData>) => ({ ...s, ...p }), emptyData);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    patch(emptyData);
    setError(null);
    const base = `devices/${id}/`;
    const err = (e: unknown) => setError(String((e as any)?.message ?? e));
    const on = (path: string, key: keyof DeviceData) => store.listen(base + path, (v) => patch({ [key]: v }), err);
    const offs = [
      on("telemetry/node1/latest", "node1"), on("telemetry/node2/latest", "node2"), on("env/latest", "env"),
      on("state", "state"), on("cause/latest", "cause"), on("health", "health"), on("config", "config"),
      store.listenLast(base + "alerts", 50, (v) => patch({ alerts: v }), err),
    ];
    return () => offs.forEach((o) => o());
  }, [store, id]);
  return { data, error };
}

export function useHistory(id: string | null, range: Range) {
  const store = useStore();
  const [rows, setRows] = useState<Record<string, any> | null>(null);
  const [series, setSeries] = useState<string>("node1");
  useEffect(() => {
    if (!id) return;
    setRows(null);
    let off: (() => void) | undefined;
    let closed = false;
    const listen = (name: string, limit: number) => {
      setSeries(name);
      off = store.listenLast(`devices/${id}/history/${name}`, limit, (v) => {
        if (closed) return;
        if (v === null && name !== HISTORY_FALLBACK.series) { off?.(); listen(HISTORY_FALLBACK.series, HISTORY_FALLBACK.limit); return; }
        setRows(v || {});
      });
    };
    listen((HISTORY_SERIES as any)[range], (HISTORY_LIMITS as any)[range]);
    return () => { closed = true; off?.(); };
  }, [store, id, range]);
  return { rows, series };
}

export type CmdState = { phase: "idle" | "sending" | "waiting" | "done" | "failed"; text: string };
export function useCmd(deviceId: string | null, uid: string | undefined) {
  const store = useStore();
  const [st, setSt] = useState<CmdState>({ phase: "idle", text: "" });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function send(cmd: string, uiCmdRecord: (c: string, u: string, n: number) => object, timeoutS: number) {
    const path = `devices/${deviceId}/ui_cmd`;
    setSt({ phase: "sending", text: "กำลังส่ง…" });
    let key: string | null;
    try { key = (await store.push(path, uiCmdRecord(cmd, uid ?? "", nowS()))).key; }
    catch (e) { setSt({ phase: "failed", text: "ส่งไม่สำเร็จ: " + String((e as any)?.message ?? e) }); return; }
    setSt({ phase: "waiting", text: "ส่งแล้ว รอเครื่องรับ…" });
    let seen = false;
    const finish = (s: CmdState) => { clearTimeout(timer); off?.(); if (alive.current) setSt(s); };
    const timer = setTimeout(() => finish({ phase: "failed", text: "เครื่องยังไม่รับคำสั่ง (ออฟไลน์อยู่หรือเปล่า?) คำสั่งจะค้างไว้ 10 นาที" }), timeoutS * 1000);
    let off: (() => void) | undefined = store.listen(`${path}/${key}`, (v) => {
      if (v !== null) seen = true;
      else if (seen) finish({ phase: "done", text: "เครื่องรับคำสั่งแล้ว" });
    });
  }
  return { st, send };
}

export function Provide({ store, children }: { store: Store; children: ReactNode }) {
  return <StoreCtx.Provider value={store}>{children}</StoreCtx.Provider>;
}
