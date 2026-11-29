import { useEffect, useState, type FormEvent } from "react";
import * as L from "../lib/logic.js";
import { nowS } from "../lib/env";
import { useCmd, useStore } from "../lib/hooks";
import type { DeviceData } from "../lib/types";
import { Btn, Card, Note } from "../ui/kit";
import { errorText } from "./Gate";
import { LineCard } from "./LineCard";

const input = "min-h-11 rounded-xl border border-line bg-raised px-3 text-text";
type Form = { pm_alert: string; fan_mode: "auto" | "manual"; manual_fan_pct: string; night_start: string; night_end: string };
const fromConfig = (c: any): Form => ({
  pm_alert: String(L.isNum(c?.pm_alert) ? c.pm_alert : 35),
  fan_mode: c?.fan_mode === "manual" ? "manual" : "auto",
  manual_fan_pct: String(L.isNum(c?.manual_fan_pct) ? c.manual_fan_pct : 50),
  night_start: c?.night_start || "22:00",
  night_end: c?.night_end || "06:00",
});

export function Settings({ d, id, user, onAdd }: { d: DeviceData; id: string; user: { uid: string; email: string | null }; onAdd: () => void }) {
  const store = useStore();
  const [f, setF] = useState<Form>(() => fromConfig(d.config));
  const [dirty, setDirty] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [filterMsg, setFilterMsg] = useState("");
  const notify = useCmd(id, user.uid);
  useEffect(() => { if (!dirty) setF(fromConfig(d.config)); }, [d.config, dirty]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF((p) => ({ ...p, [k]: v })); setDirty(true); setMsg("ยังไม่ได้บันทึก"); };

  async function save(e: FormEvent) {
    e.preventDefault();
    const res = L.validateConfig(f);
    setErrs(res.errors);
    if (!res.ok) return setMsg("ยังบันทึกไม่ได้ ตรวจช่องที่เป็นสีแดง");
    try {
      await store.update(`devices/${id}/config`, res.values);
      setDirty(false); setMsg("บันทึกแล้ว เครื่องจะใช้ค่าใหม่ภายในไม่กี่วินาที");
    } catch (x) { setMsg("บันทึกไม่สำเร็จ: " + errorText(x)); }
  }
  async function resetFilter() {
    if (!confirm("ยืนยันว่าเปลี่ยนไส้กรองใหม่แล้ว?")) return;
    try { await store.update(`devices/${id}/config`, { filter_reset_ts: nowS() }); setFilterMsg("บันทึกแล้ว"); }
    catch (x) { setFilterMsg("บันทึกไม่สำเร็จ: " + errorText(x)); }
  }
  const Err = ({ k }: { k: string }) => (errs[k] ? <span role="alert" className="text-sm text-bad">{errs[k]}</span> : null);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card title="ตั้งค่าเครื่อง" className="lg:row-span-2">
        <form className="grid gap-5" onSubmit={save} noValidate>
          <label className="grid gap-1 text-sm text-muted">แจ้งเตือนเมื่อ PM2.5 เกิน (µg/m³)
            <input type="number" inputMode="numeric" min={5} max={500} step={1} value={f.pm_alert} onChange={(e) => set("pm_alert", e.target.value)} className={input + " num text-text"} />
            <Err k="pm_alert" />
          </label>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm text-muted">พัดลม</legend>
            {(["auto", "manual"] as const).map((m) => (
              <label key={m} className="flex min-h-11 items-center gap-1">
                <input type="radio" name="fan_mode" checked={f.fan_mode === m} onChange={() => set("fan_mode", m)} className="h-11 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-[radial-gradient(circle,transparent_0_9px,var(--muted)_10px_11px,transparent_12px)] checked:bg-[radial-gradient(circle,var(--accent)_0_5px,transparent_6px_9px,var(--accent)_10px_11px,transparent_12px)]" />
                {m === "auto" ? "อัตโนมัติตามฝุ่น" : "กำหนดเอง"}
              </label>
            ))}
            {f.fan_mode === "manual" && (
              <label className="grid gap-1 text-sm text-muted">ความแรง <output className="num text-text">{f.manual_fan_pct}%</output>
                <input type="range" min={0} max={100} step={5} value={f.manual_fan_pct} onChange={(e) => set("manual_fan_pct", e.target.value)} className="h-11 w-full accent-[var(--accent)]" />
                <Err k="manual_fan_pct" />
              </label>
            )}
          </fieldset>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm text-muted">โหมดกลางคืน (พัดลมเบาลง)</legend>
            <div className="flex flex-wrap gap-3">
              <label className="grid gap-1 text-sm text-muted">เริ่ม<input type="time" value={f.night_start} onChange={(e) => set("night_start", e.target.value)} className={input + " num text-text"} /></label>
              <label className="grid gap-1 text-sm text-muted">สิ้นสุด<input type="time" value={f.night_end} onChange={(e) => set("night_end", e.target.value)} className={input + " num text-text"} /></label>
            </div>
            <Err k="night_start" /><Err k="night_end" />
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Btn type="submit" kind="primary">บันทึก</Btn>
            <span role="status" className="text-sm text-muted">{msg}</span>
          </div>
        </form>
      </Card>

      <Card title="ไส้กรอง">
        <Note>กดหลังเปลี่ยนไส้กรองใหม่ เครื่องจะเริ่มนับชั่วโมงใหม่</Note>
        <div className="mt-3 flex flex-wrap items-center gap-3"><Btn onClick={resetFilter}>เปลี่ยนไส้กรองแล้ว</Btn><span role="status" className="text-sm text-muted">{filterMsg}</span></div>
      </Card>

      <Card title="แจ้งเตือนทาง Discord">
        <Note>เครื่องส่งแจ้งเตือนเข้าห้อง Discord ที่ตั้ง webhook ไว้บน Jetson (เรื่องเดิมไม่เกิน 1 ครั้งต่อ 15 นาที)</Note>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Btn disabled={notify.st.phase === "sending" || notify.st.phase === "waiting"} onClick={() => notify.send("test_notify", L.uiCmdRecord, L.UI_CMD_TIMEOUT_S)}>ส่งข้อความทดสอบ</Btn>
          <span role="status" className="text-sm text-muted">{notify.st.text}</span>
        </div>
      </Card>

      <LineCard uid={user.uid} id={id} d={d} />

      <Card title="บัญชี">
        <Note>{"เข้าสู่ระบบเป็น " + (user.email || user.uid)}</Note>
        <div className="mt-3 flex flex-wrap gap-2"><Btn onClick={onAdd}>เพิ่มเครื่อง</Btn><Btn onClick={() => store.signOut()}>ออกจากระบบ</Btn></div>
      </Card>
    </div>
  );
}
