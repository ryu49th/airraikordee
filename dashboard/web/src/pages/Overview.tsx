import { useState } from "react";
import { Area, AreaChart, ResponsiveContainer, YAxis } from "recharts";
import { Camera, Wind } from "lucide-react";
import * as L from "../lib/logic.js";
import { useCmd, useHistory, useNow } from "../lib/hooks";
import type { DeviceData } from "../lib/types";
import { Btn, Card, Note, Stat } from "../ui/kit";
import { PmScale } from "../ui/PmScale";
import { AlertItem } from "../ui/AlertItem";
import { CausePanel } from "./Cause";

export function Overview({ d, id, uid }: { d: DeviceData; id: string; uid?: string }) {
  const now = useNow();
  const pm: number | null = L.pmShown(d.node1);
  const band = L.pmBand(pm)!;
  const n1 = d.node1 ?? {}, env = d.env ?? {}, st = d.state ?? {}, n2 = d.node2 ?? {};
  const mode = n1.mode || st.mode;
  const fan = L.isNum(n1.fan_pct) ? n1.fan_pct : st.fan_pct;
  const active = L.normalizeStateAlerts(st.alerts);
  const aim = useCmd(id, uid);
  const stale = L.isStale(d.node1?.ts, now);

  return (
    <div className="grid gap-4 xl:grid-cols-12">
      {stale && (
        <div role="status" className="rounded-xl border border-bad/50 bg-bad/10 px-4 py-3 text-sm text-bad xl:col-span-12">
          {d.node1 ? `ไม่ได้รับข้อมูลจากเครื่องมา ${L.ageText(d.node1.ts, now).replace("ที่แล้ว", "")} ค่าที่เห็นอาจไม่ใช่ค่าปัจจุบัน`
            : "ยังไม่มีข้อมูลจากเครื่องนี้ ตรวจว่าเครื่องเปิดและต่อเน็ตแล้ว"}
        </div>
      )}

      <Card className="xl:col-span-7" title="PM2.5 ในห้อง">
        <div className="grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
          <div>
            <div className="flex items-baseline gap-2">
              <span className="num text-7xl font-semibold leading-none sm:text-8xl" style={{ color: `var(--band-${band.key})` }}>{L.fmt(pm, 0)}</span>
              <span className="text-sm text-muted">µg/m³</span>
            </div>
            <p className="mt-2 text-lg font-semibold" style={{ color: `var(--band-${band.key})` }}>{band.label}</p>
            <Note>{L.isNum(n1.pm25_corrected) && L.isNum(n1.pm25) ? `ค่าดิบจากเซนเซอร์ ${L.fmt(n1.pm25, 0)} · ปรับตามความชื้นแล้ว` : " "}</Note>
            <Note>{d.node1 ? "อัปเดต " + L.ageText(d.node1.ts, now) : ""}</Note>
          </div>
          <div className="min-w-0"><Trend id={id} /></div>
        </div>
        <div className="mt-5"><PmScale value={pm} threshold={d.config?.pm_alert} /></div>
      </Card>

      <div className="grid gap-4 xl:col-span-5 xl:content-start">
        <Card title="แจ้งเตือนที่ยังเกิดอยู่">
          {active.length ? <ul className="grid gap-2">{active.map((a, i) => <AlertItem key={i} a={a} />)}</ul> : <Note>ไม่มี</Note>}
        </Card>
        <CausePanel id={id} cause={d.cause} />
      </div>

      <Card className="xl:col-span-4" title="สภาพห้อง">
        <dl>
          <Stat label="อุณหภูมิ" value={L.fmt(env.temp_c, 1, "°C")} />
          <Stat label="ความชื้น" value={L.fmt(env.rh, 0, "%")} />
          <Stat label="ความกดอากาศ" value={L.fmt(env.pressure_hpa, 0, "hPa")} />
          <Stat label="PM10" value={L.fmt(n1.pm10, 0, "µg/m³")} />
        </dl>
      </Card>

      <Card className="xl:col-span-4" title="เครื่องฟอก">
        <dl>
          <Stat label="โหมด" value={(L.UNIT_MODES as any)[mode] || mode || "–"} />
          <Stat label="พัดลม" value={L.isNum(fan) ? fan + "%" + (L.isNum(n1.fan_rpm) ? ` · ${n1.fan_rpm} rpm` : "") : "–"} />
          <Stat label="มีคนในห้อง" value={n1.person === true ? "มี" : n1.person === false ? "ไม่มี" : "–"} />
          <Stat label="ทิศหัวเครื่อง" value={L.isNum(n1.pan_deg) ? `${L.fmt(n1.pan_deg, 0)}° / ก้ม-เงย ${L.fmt(n1.tilt_deg, 0)}°` : "–"} />
          <Stat label="แบตเตอรี่" value={L.isNum(n2.est_percent) ? `${n2.est_percent}% · ${L.boxMode(n2.mode).label}` : "–"} />
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Btn disabled={aim.st.phase === "sending" || aim.st.phase === "waiting"}
            onClick={() => aim.send("aim_person", L.uiCmdRecord, L.UI_CMD_TIMEOUT_S)}>
            <Camera className="mr-2 h-4 w-4" aria-hidden />หันมาหาฉัน
          </Btn>
          <span role="status" className="text-sm text-muted">{aim.st.text}</span>
        </div>
      </Card>

      <Card className="xl:col-span-4" title="พัดลม">
        <div className="flex items-center gap-4">
          <Wind className="h-10 w-10 text-accent" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="num text-3xl font-semibold">{L.isNum(fan) ? fan : "–"}<span className="ml-1 text-sm font-normal text-muted">%</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${L.isNum(fan) ? fan : 0}%` }} /></div>
          </div>
        </div>
      </Card>
    </div>
  );
}

function Trend({ id }: { id: string }) {
  const rows = useHistory(id, "1h");
  const [h, setH] = useState(false);
  const pts = L.historySeries(rows, "pm25") as { t: number; v: number }[];
  if (!pts.length) return <Note>{rows === null ? "กำลังโหลดแนวโน้ม…" : "ยังไม่มีข้อมูลชั่วโมงที่ผ่านมา"}</Note>;
  return (
    <figure className="m-0" onPointerEnter={() => setH(true)} onPointerLeave={() => setH(false)}>
      <div className="h-24 w-full" role="img" aria-label="แนวโน้ม PM2.5 ในชั่วโมงที่ผ่านมา">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={pts} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
            <YAxis hide domain={[0, "dataMax + 10"]} />
            <Area type="monotone" dataKey="v" stroke="var(--accent)" strokeWidth={2} fill="var(--accent)" fillOpacity={h ? 0.2 : 0.1} dot={false} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-1 text-xs text-muted">PM2.5 ชั่วโมงที่ผ่านมา</figcaption>
    </figure>
  );
}
