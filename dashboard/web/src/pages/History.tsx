import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import * as L from "../lib/logic.js";
import { useHistory, type Range } from "../lib/hooks";
import type { DeviceData } from "../lib/types";
import { Card, Note, Segmented, Stat } from "../ui/kit";

const METRICS = {
  pm25: { label: "PM2.5", unit: "µg/m³", digits: 1, zero: true },
  temp_c: { label: "อุณหภูมิ", unit: "°C", digits: 1, zero: false },
  rh: { label: "ความชื้น", unit: "%", digits: 0, zero: true },
  fan_pct: { label: "พัดลม", unit: "%", digits: 0, zero: true },
} as const;
type Metric = keyof typeof METRICS;

const fmtT = (t: number, long: boolean) =>
  new Date(t * 1000).toLocaleString("th-TH", long
    ? { day: "numeric", month: "short", timeZone: "Asia/Bangkok" }
    : { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });

export function History({ d, id }: { d: DeviceData; id: string }) {
  const [range, setRange] = useState<Range>("1h");
  const [metric, setMetric] = useState<Metric>("pm25");
  const { rows, series } = useHistory(id, range);
  const meta = METRICS[metric];
  const all = useMemo(() => L.historySeries(rows, metric) as { t: number; v: number | null }[], [rows, metric]);
  const pts = useMemo(() => {
    const p = L.downsample(all) as { t: number; v: number | null }[];
    const gap = Math.max(180, p.length > 1 ? ((p[p.length - 1].t - p[0].t) / p.length) * 5 : 180);
    const out: { t: number; v: number | null }[] = [];
    p.forEach((x, i) => { if (i && x.t - p[i - 1].t > gap) out.push({ t: p[i - 1].t + 1, v: null }); out.push(x); });
    return out;
  }, [all]);
  const s = L.stats(all) as { min: number; avg: number; max: number } | null;
  const expected = series === "node1_m15" ? (L.HISTORY_LIMITS as any)[range] as number : range === "7d" ? 10080 : (L.HISTORY_LIMITS as any)[range] as number;
  const threshold = metric === "pm25" && L.isNum(d.config?.pm_alert) ? d.config!.pm_alert : null;
  const long = pts.length > 1 && pts[pts.length - 1].t - pts[0].t > 2 * 86400;

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_20rem]">
      <Card title={`${meta.label} (${meta.unit})`}
        action={<div className="flex flex-wrap gap-2">
          <Segmented label="ช่วงเวลา" value={range} onChange={setRange}
            options={[{ v: "1h", label: "1 ชม." }, { v: "24h", label: "24 ชม." }, { v: "7d", label: "7 วัน" }]} />
        </div>}>
        <div className="mb-3 overflow-x-auto">
          <Segmented label="ค่าที่แสดง" value={metric} onChange={setMetric}
            options={(Object.keys(METRICS) as Metric[]).map((k) => ({ v: k, label: METRICS[k].label }))} />
        </div>
        <div className="h-64 w-full sm:h-80 xl:h-[26rem]" role="img" aria-label={`กราฟ${meta.label}`}>
          {rows === null ? <Note>กำลังโหลด…</Note> : !pts.length ? <Note>ยังไม่มีข้อมูลในช่วงนี้</Note> : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={pts} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickCount={5} minTickGap={32}
                  tickFormatter={(t) => fmtT(t, long)} tick={{ fill: "var(--muted)", fontSize: 12 }} stroke="var(--line)" />
                <YAxis domain={meta.zero ? [0, (m: number) => Math.max(m, threshold ? threshold * 1.1 : 0)] : ["auto", "auto"]}
                  tick={{ fill: "var(--muted)", fontSize: 12 }} stroke="var(--line)" width={48} />
                {threshold && <ReferenceLine y={threshold} stroke="var(--warn)" strokeDasharray="4 4"
                  label={{ value: `เกณฑ์แจ้งเตือน ${threshold}`, fill: "var(--warn)", fontSize: 12, position: "insideTopRight" }} />}
                <Tooltip cursor={{ stroke: "var(--muted)" }} contentStyle={{ background: "var(--raised)", border: "1px solid var(--line)", borderRadius: 12, color: "var(--text)" }}
                  labelFormatter={(t) => fmtT(Number(t), false)} formatter={(v) => [`${L.fmt(Number(v), meta.digits)} ${meta.unit}`, meta.label]} />
                <Line type="monotone" dataKey="v" stroke="var(--accent)" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
        {rows !== null && all.length < expected * 0.9 && (
          <Note>{`มีข้อมูล ${all.length} จาก ${expected} นาที (ช่วงที่เครื่องปิดหรือเน็ตหลุดจะเว้นว่าง)`}</Note>
        )}
      </Card>
      <Card title="สรุปช่วงนี้" className="h-fit">
        {s ? <dl>
          <Stat label="ต่ำสุด" value={L.fmt(s.min, meta.digits, meta.unit)} />
          <Stat label="เฉลี่ย" value={L.fmt(s.avg, meta.digits, meta.unit)} />
          <Stat label="สูงสุด" value={L.fmt(s.max, meta.digits, meta.unit)} />
        </dl> : <Note>ยังไม่มีข้อมูล</Note>}
      </Card>
    </div>
  );
}
