import { useEffect, useId, useMemo, useState } from "react";
import { DetachDevice, type Detach } from "./DetachDevice";
import { SignOutButton } from "../ui/SignOutButton";
import { useCommand } from "../lib/command";
import { boxMode } from "../lib/logic.js";
import * as Tabs from "@radix-ui/react-tabs";
import * as Switch from "@radix-ui/react-switch";
import * as Slider from "@radix-ui/react-slider";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BatteryCharging, Cpu, Filter } from "lucide-react";
import type { AlertRow, Backend, HistoryPoint, House, Range } from "../lib/backend";
import { clockLabel, groupAlerts } from "../lib/alerts";
import { Card, Row, Seg, timeAgo } from "../ui/kit";
import { bandStyle } from "../ui/theme";
import { useNow } from "../lib/useHouse";
import { LoadState, ActionToast } from "../ui/states";
import { staleAge, withTimeout } from "../lib/loading";
import { reportFetch } from "../lib/online";

type Metric = "pm25" | "tempC" | "rh" | "fanPct";
const METRICS: { id: Metric; label: string; unit: string }[] = [
  { id: "pm25", label: "ฝุ่น", unit: "µg/m³" }, { id: "tempC", label: "อุณหภูมิ", unit: "°C" },
  { id: "rh", label: "ความชื้น", unit: "%" }, { id: "fanPct", label: "พัดลม", unit: "%" },
];
const RANGES: { id: Range; label: string }[] = [{ id: "1h", label: "1 ชม." }, { id: "24h", label: "24 ชม." }, { id: "7d", label: "7 วัน" }];
const FAULTS: Record<string, string> = { over_current: "กระแสสูงเกิน", over_temp: "อุณหภูมิสูงเกิน", timer: "ชาร์จนานเกินเวลา" };
const SLOTS = Array.from({ length: 48 }, (_, i) => String(Math.floor(i / 2)).padStart(2, "0") + ":" + (i % 2 ? "30" : "00"));
const tab = "min-h-11 flex-1 border-b-2 border-transparent px-2 text-[15px] text-ink-dim data-[state=active]:border-white data-[state=active]:font-semibold data-[state=active]:text-ink";

export default function Details({ be, house, onDetach }: { be: Backend; house: House; onDetach: Detach }) {
  const [activeTab, setActiveTab] = useState("history");
  return (
    <Tabs.Root value={activeTab} onValueChange={setActiveTab} className="flex min-h-0 flex-1 flex-col">
      <Tabs.List className="mx-5 mt-2 flex border-b border-glass-line" aria-label="หมวดรายละเอียด">
        <Tabs.Trigger className={tab} value="history">ประวัติ</Tabs.Trigger>
        <Tabs.Trigger className={tab} value="device">เครื่อง</Tabs.Trigger>
        <Tabs.Trigger className={tab} value="alerts">แจ้งเตือน</Tabs.Trigger>
        <Tabs.Trigger className={tab} value="settings">ตั้งค่า</Tabs.Trigger>
      </Tabs.List>
      <div className="scroll-y min-h-0 flex-1 px-5 pb-8 pt-4">
        <Tabs.Content value="history"><History be={be} house={house} /></Tabs.Content>
        <Tabs.Content value="device"><DeviceTab be={be} house={house} /></Tabs.Content>
        <Tabs.Content value="alerts"><Alerts be={be} house={house} /></Tabs.Content>
        <Tabs.Content value="settings"><Settings be={be} house={house} onDetach={onDetach} /></Tabs.Content>
      </div>
    </Tabs.Root>
  );
}

function History({ be, house }: { be: Backend; house: House }) {
  const [range, setRange] = useState<Range>("24h");
  const [metric, setMetric] = useState<Metric>("pm25");
  const [rows, setRows] = useState<HistoryPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true; setRows(null); setFailed(false);
    withTimeout(be.history(house.id, range), 20000).then((r) => { if (on) { setRows(r); reportFetch(true); } }, () => { if (on) { setFailed(true); reportFetch(false); } });
    return () => { on = false; };
  }, [be, house.id, range, tries]);
  const m = METRICS.find((x) => x.id === metric)!;
  const vals = useMemo(() => (rows ?? []).map((r) => r[metric]).filter((v): v is number => v != null), [rows, metric]);
  const stat = vals.length ? { min: Math.min(...vals), max: Math.max(...vals), avg: vals.reduce((a, b) => a + b, 0) / vals.length } : null;
  const c = metric === "pm25" ? bandStyle(house.reading.pm25).color : "#8fb4ff";
  const cause = house.device.cause;
  const gid = "g" + useId().replace(/:/g, "");
  const feedback = useCommand(be, house.id, `cause:${cause?.ts ?? ""}`);
  const answered = feedback.status === "saved" || feedback.status === "acknowledged";
  const answer = (correct: boolean) => {
    if (!cause) return;
    void feedback.run(
      () => be.causeFeedback(house.id, cause.ts, correct),
      (written) => written ? "saved" : "acknowledged",
    ).catch(() => {});
  };
  const fmtT = (t: number) => { const d = new Date(t * 1000); return range === "7d" ? d.toLocaleDateString("th-TH", { weekday: "short" }) : d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }); };
  return (
    <div className="space-y-4">
      <Seg label="ช่วงเวลา" value={range} onChange={setRange} options={RANGES} />
      <Seg label="ค่าที่ดู" value={metric} onChange={setMetric} options={METRICS} pills />
      <Card className="!p-2">
        <p className="px-2 pt-1 text-[13px] text-ink-dim">{m.label} ({m.unit})</p>
        <div className="chart-frame relative h-52">
          <LoadState loading={!rows && !failed} failed={failed} hasData={!!rows} label="กำลังโหลดประวัติ" errorText="โหลดประวัติฝุ่นไม่ได้" onRetry={() => setTries((n) => n + 1)} className="h-full">
          {rows && (
            <div className="h-full" role="img" aria-label={`กราฟ${m.label}ย้อนหลัง`}><ResponsiveContainer>
              <AreaChart data={rows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={c} stopOpacity=".45" /><stop offset="1" stopColor={c} stopOpacity="0" /></linearGradient></defs>
                <CartesianGrid stroke="rgb(255 255 255 / .1)" vertical={false} />
                <XAxis dataKey="ts" tickFormatter={fmtT} stroke="#8fa0b0" tick={{ fontSize: 11 }} minTickGap={40} />
                <YAxis stroke="#8fa0b0" tick={{ fontSize: 11 }} width={44} />
                <Tooltip contentStyle={{ background: "#1b2836", border: "1px solid #3b4b5c", borderRadius: 10, color: "#eef3f7" }} labelFormatter={(t) => fmtT(Number(t))} formatter={(v) => [`${typeof v === "number" ? Math.round(v * 10) / 10 : v} ${m.unit}`, m.label]} />
                {metric === "pm25" && <ReferenceLine y={house.device.pmAlert} stroke="#f0a04b" strokeDasharray="5 4" label={{ value: `เตือนที่ ${house.device.pmAlert}`, fill: "#f0a04b", fontSize: 11, position: "insideTopRight" }} />}
                <Area dataKey={metric} type="monotone" stroke={c} strokeWidth={2} fill={`url(#${gid})`} isAnimationActive={false} connectNulls={false} />
              </AreaChart>
            </ResponsiveContainer></div>
          )}
          </LoadState>
          {rows && rows.length === 0 && <div className="chart-placeholder absolute inset-0 grid place-items-center px-6 text-center text-ink-dim">ยังไม่มีข้อมูลช่วงนี้</div>}
        </div>
      </Card>
      {stat && (
        <div className="grid grid-cols-3 gap-2 text-center">
          {([["ต่ำสุด", stat.min], ["เฉลี่ย", stat.avg], ["สูงสุด", stat.max]] as const).map(([l, v]) => (
            <Card key={l} className="!p-3"><div className="text-[13px] text-ink-dim">{l}</div><div className="text-[20px] font-semibold tabular-nums">{v.toFixed(metric === "pm25" ? 0 : 1)}</div></Card>
          ))}
        </div>
      )}
      {rows && rows.length > 0 && (
        <Card className="history-table hidden !p-3">
          <table className="w-full table-fixed text-right text-[13px] tabular-nums">
            <caption className="mb-2 text-left text-[15px] font-semibold">ค่าที่บันทึกล่าสุด</caption>
            <thead className="text-ink-dim">
              <tr>
                <th scope="col" className="w-[24%] text-left font-normal">วันและเวลา</th>
                {METRICS.map(({ id, label, unit }) => <th key={id} scope="col" className="font-normal">{label} <span className="block">{unit}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.slice(-5).reverse().map((row) => (
                <tr key={row.ts} className="border-t border-glass-line">
                  <td className="py-1.5 text-left text-ink-dim">{new Date(row.ts * 1000).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                  {METRICS.map(({ id }) => <td key={id}>{row[id] ?? "–"}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {cause && (
        <Card>
          <div className="text-[13px] text-ink-dim">ตอนนี้ระบบคิดว่าฝุ่นมาจาก</div>
          <div className="text-[18px] font-semibold">{cause.label}</div>
          {!answered ? (
            <div className="mt-3 flex gap-2">
              <button disabled={feedback.status === "pending"} onClick={() => answer(true)} className="min-h-11 flex-1 rounded-full bg-white text-[15px] font-semibold text-[#12222e]">ใช่</button>
              <button disabled={feedback.status === "pending"} onClick={() => answer(false)} className="min-h-11 flex-1 rounded-full border border-glass-line text-[15px]">ไม่ใช่</button>
            </div>
          ) : <p className="mt-2 text-[14px] text-ink-dim">{feedback.status === "saved" ? "ขอบคุณ บันทึกคำตอบแล้ว" : "ขอบคุณสำหรับคำตอบ"}</p>}
          {feedback.status === "failed" && <p role="alert" className="mt-2 text-[14px] text-danger">บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง</p>}
        </Card>
      )}
    </div>
  );
}

function Bar({ pct, color }: { pct: number; color: string }) {
  return <div className="h-2 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full" style={{ width: pct + "%", background: color }} /></div>;
}

function DeviceTab({ be, house }: { be: Backend; house: House }) {
  const d = house.device, now = useNow();
  const fp = d.filterPct ?? 100;
  const fc = fp > 30 ? "#5fd4a0" : fp > 10 ? "#e8d36a" : "#ef6a5b";
  return (
    <div className="device-grid space-y-4">
      <Card>
        <div className="mb-1 flex items-center gap-2 text-[16px] font-semibold"><Filter size={18} aria-hidden /> ไส้กรอง</div>
        {d.filterPct == null ? <p className="text-[14px] text-ink-dim">เครื่องยังไม่ได้ส่งชั่วโมงใช้งานไส้กรองมา จึงยังบอกอายุที่เหลือไม่ได้</p> : <>
          <div className="mb-2 flex justify-between text-[14px]"><span className="text-ink-dim">อายุที่เหลือ</span><span className="tabular-nums">{Math.round(d.filterPct)}% · {d.filterPct! > 30 ? "ปกติ" : d.filterPct > 10 ? "ใกล้เปลี่ยน" : "ควรเปลี่ยน"}</span></div>
          <Bar pct={d.filterPct} color={fc} /></>}
        {d.filterClogging && <p className="mt-2 text-[14px] text-[#f0a04b]">ไส้กรองเริ่มตัน ลมออกน้อยกว่าปกติ</p>}
      </Card>
      {d.charger && (
        <Card>
          <div className="mb-1 flex items-center gap-2 text-[16px] font-semibold"><BatteryCharging size={18} aria-hidden /> กล่องชาร์จ</div>
          <Row label="สถานะ" value={(boxMode(d.charger.mode) as { label: string }).label} />
          {d.charger.batteryPct != null && <Row label="แบตเตอรี่" value={d.charger.batteryPct + "%"} />}
          {d.charger.fault && <p className="text-[14px] text-danger">{FAULTS[d.charger.fault] ?? "เครื่องชาร์จมีปัญหา"}</p>}
        </Card>
      )}
      <Card>
        <div className="mb-1 flex items-center gap-2 text-[16px] font-semibold"><Cpu size={18} aria-hidden /> สถานะเครื่อง</div>
        <Row label="การเชื่อมต่อ" value={d.online ? "ออนไลน์" : "ออฟไลน์"} />
        <Row label="ข้อมูลล่าสุด" value={timeAgo(d.lastSeenTs, now)} />
        {d.fault && <p className="text-[14px] text-danger">{d.fault}</p>}
        <details className="mt-1">
          <summary className="flex min-h-11 cursor-pointer items-center text-[14px] text-ink-dim">ข้อมูลสำหรับช่าง</summary>
          <Row label="หน่วยความจำ" value={d.node.ramPct == null ? "–" : d.node.ramPct + "%"} />
          <Row label="พื้นที่เก็บข้อมูล" value={d.node.diskPct == null ? "–" : d.node.diskPct + "%"} />
        </details>
      </Card>
    </div>
  );
}

function Alerts({ be, house }: { be: Backend; house: House }) {
  const [rows, setRows] = useState<AlertRow[] | null>(null);
  const [err, setErr] = useState(false);
  const [okAt, setOkAt] = useState(0);
  const [tries, setTries] = useState(0);
  const now = useNow(5000);
  useEffect(() => { let on = true; const load = () => be.alerts(house.id).then((r) => { if (on) { setRows(r); setErr(false); setOkAt(Date.now()); reportFetch(true); } }, () => { if (on) { setErr(true); reportFetch(false); } }); load(); const t = setInterval(load, 4000); return () => { on = false; clearInterval(t); }; }, [be, house.id, tries]);
  const retry = () => setTries((n) => n + 1);
  const empty = <Card><p className="text-[16px] font-semibold">ยังไม่มีแจ้งเตือน</p><p className="mt-1 text-[14px] text-ink-dim">เมื่อฝุ่นสูงกว่า {house.device.pmAlert} µg/m³ จะแจ้งทาง LINE และเก็บไว้ที่นี่</p></Card>;
  const col = { warn: "#f0a04b", bad: "#ef6a5b", info: "#8fb4ff" };
  const list = rows && <div className="space-y-2">{groupAlerts(rows).map((a) => (
    <Card key={a.id} className="!p-3">
      <div className="flex items-baseline justify-between gap-2"><b className="text-[16px]" style={{ color: col[a.level] }}>{a.title}</b><span className="shrink-0 text-[12px] text-ink-dim">{timeAgo(a.lastTs, now)}</span></div>
      <p className="text-[14px] text-ink-dim">{a.text}</p>
      {a.count > 1 && <p className="mt-1 text-[13px] tabular-nums">เกิด {a.count} ครั้ง ตั้งแต่ {clockLabel(a.firstTs, now)} ถึง {clockLabel(a.lastTs, now)}</p>}
      {a.detail && <details className="text-[12px] text-ink-dim"><summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4">ข้อมูลสำหรับช่าง</summary><p className="break-words">{a.detail}</p></details>}
    </Card>
  ))}</div>;
  return <LoadState loading={!rows && !err} failed={err} hasData={!!rows} label="กำลังโหลดแจ้งเตือน" errorText="โหลดแจ้งเตือนไม่ได้" onRetry={retry} age={staleAge(okAt / 1000, Date.now() / 1000)} className="min-h-40">{rows && !rows.length ? empty : list}</LoadState>;
}

function Settings({ be, house, onDetach }: { be: Backend; house: House; onDetach: Detach }) {
  const d = house.device;
  const canToggleNight = be.mock || d.nightToggle === true;
  const nightOff = canToggleNight && !d.nightEnabled;
  const uid = useId().replace(/:/g, "");
  const owner = house.members.find((m) => m.personId === be.me().id)?.role === "owner";
  const [room, setRoom] = useState(d.room), [name, setName] = useState(house.name);
  const [pm, setPm] = useState(d.pmAlert);
  const [confirmFilter, setConfirmFilter] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string; retry?: () => void } | null>(null);
  useEffect(() => setPm(d.pmAlert), [d.pmAlert]);
  useEffect(() => setRoom(d.room), [d.room]);
  useEffect(() => setName(house.name), [house.name]);
  useEffect(() => { if (!note?.ok) return; const t = setTimeout(() => setNote(null), 2500); return () => clearTimeout(t); }, [note]);
  const roomCommand = useCommand(be, house.id, "room");
  const nameCommand = useCommand(be, house.id, "name");
  const pmCommand = useCommand(be, house.id, "pm-alert");
  const nightEnabled = useCommand(be, house.id, "night-enabled");
  const nightStart = useCommand(be, house.id, "night-start");
  const nightEnd = useCommand(be, house.id, "night-end");
  const filter = useCommand(be, house.id, "reset-filter");
  const link = useCommand(be, house.id, "line-link");
  const save = (command: ReturnType<typeof useCommand>, write: () => Promise<unknown>, revert?: () => void) =>
    void command.run(async () => {
      try {
        await write();
        reportFetch(true);
        setNote({ ok: true, text: "บันทึกแล้ว" });
      } catch {
        reportFetch(false);
        revert?.();
        setNote({ ok: false, text: "บันทึกไม่สำเร็จ", retry: () => { setNote(null); save(command, write, revert); } });
      }
    });
  const field = "min-h-11 w-full rounded-xl border border-glass-line bg-black/25 px-3 text-[16px] disabled:opacity-70";
  const [linkCode, setLinkCode] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {be.householdEditing && <Card>
        <label className="block text-[14px] text-ink-dim" htmlFor={uid + "room"}>ชื่อห้อง</label>
        <input id={uid + "room"} className={field} value={room} maxLength={30} disabled={!owner || roomCommand.status === "pending"} onChange={(e) => setRoom(e.target.value)} onBlur={() => !room.trim() ? setRoom(d.room) : room !== d.room && save(roomCommand, () => be.rename(house.id, { room }), () => setRoom(d.room))} />
        <label className="mt-3 block text-[14px] text-ink-dim" htmlFor={uid + "hname"}>ชื่อบ้าน</label>
        <input id={uid + "hname"} className={field} value={name} maxLength={30} disabled={!owner || nameCommand.status === "pending"} onChange={(e) => setName(e.target.value)} onBlur={() => !name.trim() ? setName(house.name) : name !== house.name && save(nameCommand, () => be.rename(house.id, { house: name }), () => setName(house.name))} />
        {!owner && <p className="mt-2 text-[13px] text-ink-dim">เจ้าของเท่านั้นที่เปลี่ยนชื่อได้</p>}
      </Card>}
      <Card>
        <div className="flex items-baseline justify-between"><label htmlFor={uid + "pma"} className="text-[16px] font-semibold">แจ้งเตือนเมื่อฝุ่นเกิน</label><span className="tabular-nums">{pm} µg/m³</span></div>
        <Slider.Root data-no-pull className="relative mt-3 flex h-11 touch-none items-center" min={15} max={100} step={5} value={[pm]} disabled={pmCommand.status === "pending"} onValueChange={([v]) => setPm(v)} onValueCommit={([v]) => save(pmCommand, () => be.setPmAlert(house.id, v), () => setPm(d.pmAlert))} aria-label="ระดับฝุ่นที่แจ้งเตือน">
          <Slider.Track className="relative h-1.5 grow rounded-full bg-white/20"><Slider.Range className="absolute h-full rounded-full bg-white" /></Slider.Track>
          <Slider.Thumb id={uid + "pma"} className="block size-7 rounded-full bg-white shadow" aria-label="ระดับฝุ่นที่แจ้งเตือน" />
        </Slider.Root>
      </Card>
      <Card>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <label htmlFor={canToggleNight ? uid + "night" : undefined} className="min-w-0 text-[16px] font-semibold">เวลาโหมดกลางคืน</label>
          {canToggleNight && <Switch.Root id={uid + "night"} checked={d.nightEnabled} disabled={nightEnabled.status === "pending"} onCheckedChange={(v) => save(nightEnabled, () => be.setNight(house.id, { enabled: v }))} className="relative h-7 w-12 shrink-0 rounded-full bg-white/20 after:absolute after:-inset-y-2 after:inset-x-0 data-[state=checked]:bg-[#5fd4a0]">
            <Switch.Thumb className="block size-5 translate-x-1 rounded-full bg-white transition-transform data-[state=checked]:translate-x-6" />
          </Switch.Root>}
        </div>
        <p className="mt-1 text-[14px] text-ink-dim">{nightOff ? "ปิดโหมดกลางคืนอยู่ เครื่องทำงานตามปกติตลอดวัน"
          : be.mock ? `จำกัดพัดลมอัตโนมัติไม่เกิน ${d.nightFanMax}% เมื่อเปิดโหมดกลางคืน`
          : canToggleNight ? "ตามเวลาที่ตั้งไว้ เครื่องจะคงทิศทางลมล่าสุดและจำกัดความแรงพัดลมในโหมดอัตโนมัติ"
          : "ช่วงนี้เครื่องคงทิศทางลมล่าสุดและจำกัดความแรงพัดลมในโหมดอัตโนมัติ"}</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="text-[13px] text-ink-dim">เริ่ม<select className={field} value={d.nightStart} disabled={nightOff || nightStart.status === "pending"} onChange={(e) => { const start = e.target.value; save(nightStart, () => be.setNight(house.id, { start })); }}>{SLOTS.map((t) => <option key={t} value={t}>{t} น.</option>)}</select></label>
          <label className="text-[13px] text-ink-dim">สิ้นสุด<select className={field} value={d.nightEnd} disabled={nightOff || nightEnd.status === "pending"} onChange={(e) => { const end = e.target.value; save(nightEnd, () => be.setNight(house.id, { end })); }}>{SLOTS.map((t) => <option key={t} value={t}>{t} น.</option>)}</select></label>
        </div>
      </Card>
      <Card>
        <p className="text-[16px] font-semibold">เปลี่ยนไส้กรองแล้ว</p>
        <p className="text-[14px] text-ink-dim">นับอายุไส้กรองใหม่เป็น 100%</p>
        {confirmFilter ? (
          <div className="mt-3 flex gap-2">
            <button disabled={filter.status === "pending"} onClick={() => { save(filter, () => be.resetFilter(house.id)); setConfirmFilter(false); }} className="min-h-11 flex-1 rounded-full bg-white font-semibold text-[#12222e]">ยืนยัน</button>
            <button onClick={() => setConfirmFilter(false)} className="min-h-11 flex-1 rounded-full border border-glass-line">ยกเลิก</button>
          </div>
        ) : <button disabled={filter.status === "pending"} onClick={() => setConfirmFilter(true)} className="mt-3 min-h-11 w-full rounded-full border border-glass-line">รีเซ็ตอายุไส้กรอง</button>}
      </Card>
      {be.lineLinkCode && <Card>
        <p className="text-[16px] font-semibold">เชื่อม LINE ด้วยรหัส</p>
        <p className="text-[14px] text-ink-dim">ใช้เมื่อเข้าด้วยอีเมล ส่งข้อความตามนี้ในแชต LINE ภายใน 10 นาที</p>
        {linkCode ? <p className="mt-3 text-center text-[20px] font-semibold tracking-widest">เชื่อม {linkCode}</p>
          : <button disabled={link.status === "pending"} onClick={() => void link.run(() => be.lineLinkCode!()).then((code) => { if (code) setLinkCode(code); }, () => setNote({ ok: false, text: "สร้างรหัสไม่สำเร็จ" }))} className="mt-3 min-h-11 w-full rounded-full border border-glass-line">สร้างรหัส</button>}
      </Card>}
      <DetachDevice house={house} uid={be.me().id} onDetach={onDetach} label="ถอดพัดลมฟอกอากาศนี้ออกจากบัญชี" />
      {be.signOut && <SignOutButton signOut={be.signOut} />}
      <div className="sticky bottom-2 z-10">
        {note && !note.ok && note.retry && <ActionToast text={note.text} onRetry={note.retry} onHide={() => setNote(null)} hideAfterMs={10000} className="mb-0" />}
        <div role="status" aria-live="polite" className="pointer-events-none flex min-h-9 justify-center">
          {note?.ok && <span className="rounded-full bg-[#1b2836] px-4 py-2 text-[14px] text-[#5fd4a0] shadow-lg">{note.text}</span>}
          {note && !note.ok && !note.retry && <span className="rounded-full bg-[#1b2836] px-4 py-2 text-[14px] text-danger shadow-lg">{note.text}</span>}
        </div>
      </div>
    </div>
  );
}
