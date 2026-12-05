import { useEffect, useState } from "react";
import type { AlertRow, Backend } from "./backend";
import { reportFetch } from "./online";

export function useAlertHistory(be: Backend, houseId: string, refreshMs = 4000) {
  const [rows, setRows] = useState<AlertRow[] | null>(null);
  const [err, setErr] = useState(false);
  const [okAt, setOkAt] = useState(0);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let active = true;
    const load = () => be.alerts(houseId).then((result) => {
      if (!active) return;
      setRows(result);
      setErr(false);
      setOkAt(Date.now());
      reportFetch(true);
    }, () => {
      if (!active) return;
      setErr(true);
      reportFetch(false);
    });
    void load();
    const timer = setInterval(load, refreshMs);
    return () => { active = false; clearInterval(timer); };
  }, [be, houseId, tries, refreshMs]);
  return { rows, err, okAt, retry: () => setTries((n) => n + 1) };
}

// gateway text for these types is a diagnostic, so it only appears in the collapsed detail
const PLAIN: Record<string, { title: string; text: string }> = {
  sensor_fail: { title: "อ่านอุณหภูมิและความชื้นไม่ได้", text: "ค่าอุณหภูมิและความชื้นอาจไม่อัปเดต ถ้าเป็นบ่อยให้แจ้งทีมดูแล" },
  uart_fail: { title: "เครื่องไม่ตอบคำสั่ง", text: "ส่วนควบคุมพัดลมไม่ตอบ ปิดแล้วเปิดเครื่องใหม่ ถ้ายังไม่หายให้แจ้งทีมดูแล" },
  node_offline: { title: "เครื่องขาดการติดต่อ", text: "เช็กว่าเครื่องเสียบไฟอยู่และ Wi-Fi ใช้งานได้" },
  charge_cut_temp: { title: "หยุดชาร์จเพราะร้อนเกิน", text: "ถอดสายชาร์จแล้วรอให้เครื่องเย็นลง" },
  charge_fault: { title: "ที่ชาร์จขัดข้อง", text: "เช็กสายชาร์จและที่ชาร์จ แล้วกดรีเซ็ตในแอป" },
};
const SAME_EPISODE_S = 6 * 3600;

export interface AlertGroup { id: string; level: AlertRow["level"]; title: string; text: string; detail: string | null; count: number; firstTs: number; lastTs: number }

// newest first, so each group keeps its latest alert text
export function groupAlerts(rows: AlertRow[]): AlertGroup[] {
  const groups: AlertGroup[] = [], open = new Map<string, AlertGroup>();
  for (const row of rows) {
    const kind = row.type || row.title, found = open.get(kind);
    if (found && found.firstTs - row.ts <= SAME_EPISODE_S) {
      found.count += 1;
      found.firstTs = row.ts;
      found.id = row.id;
      continue;
    }
    const plain = PLAIN[row.type ?? ""];
    const group = { id: row.id, level: row.level, title: plain?.title ?? row.title, text: plain?.text ?? row.text, detail: plain && row.text ? row.text : null, count: 1, firstTs: row.ts, lastTs: row.ts };
    groups.push(group);
    open.set(kind, group);
  }
  return groups;
}

export function clockLabel(ts: number, nowTs: number): string {
  const when = new Date(ts * 1000), zone = "Asia/Bangkok";
  const day = (d: Date) => d.toLocaleDateString("th-TH", { timeZone: zone, day: "numeric", month: "short" });
  const time = when.toLocaleTimeString("th-TH", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return day(when) === day(new Date(nowTs * 1000)) ? `${time} น.` : `${day(when)} ${time} น.`;
}
