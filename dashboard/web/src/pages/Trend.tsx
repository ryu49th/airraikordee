import { useState } from "react";
import { Area, AreaChart, ResponsiveContainer, YAxis } from "recharts";
import * as L from "../lib/logic.js";
import { useHistory } from "../lib/hooks";
import { Note } from "../ui/kit";

export default function Trend({ id }: { id: string }) {
  const { rows } = useHistory(id, "1h");
  const [h, setH] = useState(false);
  const pts = L.historySeries(rows, "pm25") as { t: number; v: number }[];
  if (!pts.length) return <Note>{rows === null ? "กำลังโหลดแนวโน้ม…" : "ยังไม่มีข้อมูลชั่วโมงที่ผ่านมา"}</Note>;
  return (
    <figure className="m-0" onPointerEnter={() => setH(true)} onPointerLeave={() => setH(false)}>
      <div className="h-24 w-full sm:h-32 xl:h-44" role="img" aria-label="แนวโน้ม PM2.5 ในชั่วโมงที่ผ่านมา">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={pts} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
            <YAxis hide domain={[(m: number) => Math.max(0, Math.floor(m - 3)), (m: number) => Math.ceil(m + 3)]} />
            <Area type="monotone" dataKey="v" stroke="var(--accent)" strokeWidth={2} fill="var(--accent)" fillOpacity={h ? 0.2 : 0.1} dot={false} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-1 text-xs text-muted">PM2.5 ชั่วโมงที่ผ่านมา</figcaption>
    </figure>
  );
}
