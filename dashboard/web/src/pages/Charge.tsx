import clsx from "clsx";
import * as L from "../lib/logic.js";
import { useCmd, useNow } from "../lib/hooks";
import type { DeviceData } from "../lib/types";
import { Btn, Card, Note, Stat } from "../ui/kit";

const TONE: Record<string, string> = { ok: "bg-ok/15 text-ok", bad: "bg-bad/15 text-bad", info: "bg-info/15 text-info", muted: "bg-raised text-muted" };
const FAULT: Record<string, string> = { over_current: "กระแสเกิน", over_temp: "ร้อนเกิน", timer: "ชาร์จนานเกิน 4 ชั่วโมง" };

export function Charge({ d, id, uid }: { d: DeviceData; id: string; uid?: string }) {
  const now = useNow();
  const n2 = d.node2;
  const m = L.boxMode(n2?.mode);
  const pct: number | null = n2 && L.isNum(n2.est_percent) ? n2.est_percent : null;
  const present = useCmd(id, uid);
  const fault = n2?.mode === "FAULT";
  const busy = present.st.phase === "sending" || present.st.phase === "waiting";
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="ที่ชาร์จ">
        <p className="flex flex-wrap items-center gap-2">
          <span className={clsx("rounded-full px-3 py-1 text-sm font-semibold", TONE[m.tone])}>{n2 ? m.label : "ยังไม่มีข้อมูล"}</span>
          <span className="text-sm text-muted">{!n2 ? "" : n2.plugged ? "สายเสียบอยู่" : "ไม่ได้เสียบสาย"}</span>
        </p>
        <div className="num mt-4 text-6xl font-semibold leading-none">{pct ?? "–"}<span className="ml-1 text-lg font-normal text-muted">%</span></div>
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-raised" role="progressbar" aria-label="แบตเตอรี่" aria-valuenow={pct ?? 0} aria-valuemin={0} aria-valuemax={100}>
          <div className={clsx("h-full rounded-full transition-[width] duration-700", pct !== null && pct < 25 ? "bg-bad" : "bg-accent")} style={{ width: `${pct ?? 0}%` }} />
        </div>
        {fault && <p role="alert" className="mt-4 rounded-xl border border-bad/50 bg-bad/10 p-3 text-sm text-bad">
          หยุดชาร์จ{FAULT[n2!.fault] ? "เพราะ" + FAULT[n2!.fault] : ""} แก้สาเหตุก่อน แล้วกดรีเซ็ตกล่องชาร์จ</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Btn kind="primary" disabled={busy} onClick={() => present.send("confirm_present", L.uiCmdRecord, L.UI_CMD_TIMEOUT_S)}>ฉันอยู่ในห้อง ชาร์จได้</Btn>
          {fault && <Btn kind="danger" disabled={busy} onClick={() => {
            if (confirm("แก้สาเหตุแล้ว (สายไม่ร้อน ไม่มีกลิ่นไหม้) และต้องการรีเซ็ตกล่องชาร์จ?")) present.send("reset_fault", L.uiCmdRecord, L.UI_CMD_TIMEOUT_S);
          }}>รีเซ็ตกล่องชาร์จ</Btn>}
          <span role="status" className="text-sm text-muted">{present.st.text}</span>
        </div>
      </Card>
      <div className="grid content-start gap-4">
        <Card title="ค่าที่วัดได้">
          <dl>
            <Stat label="แรงดัน" value={L.fmt(n2?.voltage, 2, "V")} />
            <Stat label="กระแส" value={L.fmt(n2?.current_a, 2, "A")} />
            <Stat label="อุณหภูมิแบต" value={L.fmt(n2?.batt_temp_c, 1, "°C")} />
            <Stat label="อุณหภูมิในกล่อง" value={L.fmt(n2?.temp_c, 1, "°C")} />
          </dl>
          <Note>{n2 ? "อัปเดต " + L.ageText(n2.ts, now) : ""}</Note>
        </Card>
        <Card title="กติกาความปลอดภัย">
          <Note>ชาร์จได้เฉพาะเมื่อมีคนอยู่ในห้องภายใน 15 นาที และแบตไม่ร้อนเกิน 45 °C ถ้ากล้องมองไม่เห็นคุณ กด "ฉันอยู่ในห้อง" แล้วเครื่องจะนับว่ามีคนเฝ้าไปอีก 15 นาที</Note>
        </Card>
      </div>
    </div>
  );
}
