import { useEffect, useId, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Backend, HistoryPoint, House, Range } from "../lib/backend";
import { withTimeout } from "../lib/loading";
import { reportFetch } from "../lib/online";
import { LoadState } from "../ui/states";
import { ACCENT } from "../ui/theme";

export type Metric = "pm25" | "tempC" | "rh" | "fanPct";

export function useHistory(be: Backend, houseId: string, range: Range, refreshMs?: number) {
  const [rows, setRows] = useState<HistoryPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let active = true;
    setRows(null);
    setFailed(false);
    const load = () => withTimeout(be.history(houseId, range), 20000).then((result) => {
      if (!active) return;
      setRows(result);
      setFailed(false);
      reportFetch(true);
    }, () => {
      if (!active) return;
      setFailed(true);
      reportFetch(false);
    });
    void load();
    const timer = refreshMs ? setInterval(load, refreshMs) : undefined;
    return () => { active = false; clearInterval(timer); };
  }, [be, houseId, range, tries, refreshMs]);

  return { rows, failed, retry: () => setTries((n) => n + 1) };
}

export function HistoryChart({ rows, metric, label, unit, color, threshold, fmtT, window }: {
  rows: HistoryPoint[]; metric: Metric; label: string; unit: string; color: string;
  threshold?: number; fmtT: (ts: number) => string; window?: [number, number];
}) {
  const gid = "g" + useId().replace(/:/g, "");
  const desktop = !!window;
  const axisColor = desktop ? "#b6cbc0" : "#8fa0b0";
  return (
    <div className="h-full" role={desktop ? undefined : "img"} aria-label={desktop ? undefined : `กราฟ${label}ย้อนหลัง`}>
      <ResponsiveContainer>
        <AreaChart data={rows} title={desktop ? "กราฟ PM2.5 ย้อนหลัง 24 ชั่วโมง" : undefined}
          margin={desktop ? { top: 8, right: 18, left: -6, bottom: 0 } : { top: 8, right: 8, left: -18, bottom: 0 }}>
          <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity={desktop ? ".18" : ".45"} /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
          <CartesianGrid stroke="rgb(255 255 255 / .1)" vertical={desktop} />
          <XAxis dataKey="ts" tickFormatter={fmtT} stroke={axisColor} tick={{ fontSize: desktop ? 12 : 11 }} minTickGap={40}
            {...(window && { type: "number", domain: window, ticks: Array.from({ length: 5 }, (_, i) => window[0] + i * 21600), allowDataOverflow: true })} />
          <YAxis stroke={axisColor} tick={{ fontSize: desktop ? 12 : 11 }} width={44}
            {...(desktop && { domain: [0, "auto"], tickCount: 4, allowDecimals: false })} />
          <Tooltip contentStyle={{ background: desktop ? "#151a21" : "#1b2836", border: "1px solid #3b4b5c", borderRadius: 10, color: "#eef3f7" }}
            labelFormatter={(t) => fmtT(Number(t))} formatter={(v) => [`${typeof v === "number" ? Math.round(v * 10) / 10 : v} ${unit}`, label]} />
          {threshold != null && <ReferenceLine y={threshold} stroke={desktop ? "#ffcd98" : "#f0a04b"} strokeDasharray="5 4"
            ifOverflow={desktop ? "extendDomain" : "discard"}
            label={desktop ? undefined : { value: `เตือนที่ ${threshold}`, fill: "#f0a04b", fontSize: 11, position: "insideTopRight" }} />}
          <Area dataKey={metric} type={desktop ? "linear" : "monotone"} stroke={color} strokeWidth={2} fill={`url(#${gid})`}
            isAnimationActive={false} connectNulls={false}
            dot={desktop ? ({ index, cx, cy }) => {
              const isolated = rows[index]?.pm25 != null && rows[index - 1]?.pm25 == null && rows[index + 1]?.pm25 == null;
              return isolated && cx != null && cy != null ? <circle key={index} cx={cx} cy={cy} r={3} fill={color} /> : null;
            } : false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

const day = 24 * 60 * 60;
const chartClock = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const formatChartTime = (ts: number) => chartClock.format(ts * 1000);

export function pmHistoryWindow(rows: HistoryPoint[], end: number, interval: number): HistoryPoint[] {
  const points: HistoryPoint[] = [];
  for (const row of rows) {
    if (row.ts < end - day || row.ts > end) continue;
    const last = points.at(-1);
    if (last && last.pm25 != null && row.pm25 != null && row.ts - last.ts > interval * 1.5) {
      points.push({ ts: last.ts + interval, pm25: null, tempC: null, rh: null, fanPct: null });
    }
    points.push(row);
  }
  return points;
}

export function DesktopHistory({ be, house, now }: { be: Backend; house: House; now: number }) {
  const { rows, failed, retry } = useHistory(be, house.id, "24h", 60000);
  const end = Math.ceil(now / 60) * 60;
  const interval = be.mock ? 300 : 60;
  const points = useMemo(() => pmHistoryWindow(rows ?? [], end, interval), [rows, end, interval]);
  const hasPoints = points.some((point) => point.pm25 != null);

  return (
    <div className="cc-chart-body">
      <LoadState loading={!rows && !failed} failed={failed} hasData={!!rows} label="กำลังโหลดประวัติ"
        errorText="โหลดประวัติฝุ่นไม่ได้" onRetry={retry} className="cc-chart-state">
        {hasPoints
          ? <HistoryChart rows={points} metric="pm25" label="PM2.5" unit="µg/m³" color={ACCENT}
              threshold={house.device.pmAlert} fmtT={formatChartTime} window={[end - day, end]} />
          : <p className="cc-chart-state">ยังไม่มีค่าฝุ่นในช่วงนี้</p>}
      </LoadState>
    </div>
  );
}
