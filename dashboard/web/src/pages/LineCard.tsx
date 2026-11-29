import { useEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import * as L from "../lib/logic.js";
import { nowS } from "../lib/env";
import { useStore } from "../lib/hooks";
import type { DeviceData } from "../lib/types";
import { Btn, Card, Note } from "../ui/kit";
import { errorText } from "./Gate";

const TTL_S = 10 * 60;   // the bot accepts a code for 10 minutes (functions/index.js)

export function LineCard({ uid, id, d }: { uid: string; id: string; d: DeviceData }) {
  const store = useStore();
  const [line, setLine] = useState<{ ts?: number } | null>(null);
  const [code, setCode] = useState<{ value: string; madeAt: number; baseTs: number | null } | null>(null);
  const [left, setLeft] = useState(0);
  const [msg, setMsg] = useState("");
  const serverNow = () => nowS() + store.serverOffsetS;
  const lineRef = useRef(line);
  lineRef.current = line;

  useEffect(() => store.listen(`users/${uid}/line`, setLine, () => setLine(null)), [store, uid]);

  useEffect(() => {
    if (!code) return;
    const tick = () => {
      const s = code.madeAt + TTL_S - serverNow();
      if (s <= 0) { setCode(null); setMsg("รหัสหมดอายุ สร้างรหัสใหม่ได้"); return; }
      setLeft(s);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [code]);

  useEffect(() => {
    if (code && line && L.isNum(line.ts) && line.ts !== code.baseTs) { setCode(null); setMsg("เชื่อมกับ LINE แล้ว"); }
  }, [line, code]);

  async function make() {
    const value = L.newLinkCode();
    const madeAt = serverNow();
    setMsg("");
    try {
      await store.update(`users/${uid}`, { linkcode: value, linkcode_ts: madeAt });
      setCode({ value, madeAt, baseTs: L.isNum(lineRef.current?.ts) ? lineRef.current!.ts! : null });
    } catch (e) { setMsg("สร้างรหัสไม่สำเร็จ: " + errorText(e)); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText("เชื่อม " + code!.value); setMsg("คัดลอกแล้ว วางในแชต LINE ได้เลย"); }
    catch { setMsg("คัดลอกไม่ได้ กดค้างที่ข้อความเพื่อคัดลอก"); }
  }
  const notify = d.config?.notify?.line;
  async function toggle(on: boolean) {
    try { await store.update(`devices/${id}/config/notify/line`, { enabled: on, set_ts: nowS() }); setMsg(on ? "เปิดแจ้งเตือนทาง LINE แล้ว" : "ปิดแจ้งเตือนทาง LINE แล้ว"); }
    catch (e) { setMsg("บันทึกไม่สำเร็จ: " + errorText(e)); }
  }

  return (
    <Card title="LINE">
      <Note>เชื่อมบัญชีนี้กับ LINE เพื่อดูค่าฝุ่น สั่งพัดลม และรับแจ้งเตือนในแชต</Note>
      <p role="status" className="mt-2 text-sm font-semibold">
        {line && L.isNum(line.ts)
          ? "เชื่อมกับ LINE แล้วเมื่อ " + new Date(line.ts! * 1000).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" })
          : "ยังไม่ได้เชื่อมกับ LINE"}
      </p>
      <div className="mt-3"><Btn kind="primary" onClick={make}>{line ? "สร้างรหัสเชื่อมใหม่" : "สร้างรหัสเชื่อม LINE"}</Btn></div>
      {code && (
        <div className="mt-4 rounded-xl border border-line bg-raised p-3">
          <p className="text-sm text-muted">ส่งข้อความนี้ในแชต LINE ของ AirRaiKorDee (ใช้ได้ครั้งเดียว ภายใน 10 นาที)</p>
          <p className="num my-2 break-all text-2xl font-semibold tracking-widest">เชื่อม {code.value}</p>
          <Btn onClick={copy}><Copy className="mr-2 h-4 w-4" aria-hidden />คัดลอก</Btn>
          <p className="num mt-2 text-sm text-muted">รอข้อความจาก LINE… ใช้ได้อีก {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p>
        </div>
      )}
      {notify && (
        <label className="mt-4 flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={Boolean(notify.enabled)} onChange={(e) => toggle(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" />
          รับแจ้งเตือนของเครื่องนี้ทาง LINE
        </label>
      )}
      <p role="status" className="mt-2 text-sm text-muted">{msg}</p>
    </Card>
  );
}
