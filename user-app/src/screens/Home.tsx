import { useContext, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useSwipeUp } from "../lib/swipe";
import { ChevronUp, ChevronRight, WifiOff, Users } from "lucide-react";
import { useCommand } from "../lib/command";
import type { Backend, FanMode, House } from "../lib/backend";
import type { Panel } from "../lib/layout";
import { useNow } from "../lib/useHouse";
import { SheetHost } from "../ui/Sheet";
import { preloadDetails } from "./DetailsSheet";
import { Ring } from "../ui/Ring";
import { Airflow } from "../ui/Airflow";
import { Avatar, Seg, Card, timeAgo } from "../ui/kit";
import { topMembers } from "../lib/members";
import { bandStyle, hintFor, OFFLINE_BG } from "../ui/theme";
import { ActionToast } from "../ui/states";
import { commandAck } from "../lib/loading";
import { FAN_TARGET_PCT } from "../lib/fan";
import { reportFetch } from "../lib/online";

const FAN: { id: FanMode; label: string }[] = [{ id: "quiet", label: "เงียบ" }, { id: "auto", label: "อัตโนมัติ" }, { id: "strong", label: "แรง" }];
const FAN_NOTE: Record<FanMode, string> = { auto: "ปรับเองตามฝุ่น", quiet: "ลมเบา เสียงเงียบ", strong: "ลมแรงสุด" };

export function Home({ be, house, paused, panel, onDetails, onMembers }: {
  be: Backend; house: House; paused: boolean; panel: Panel | null;
  onDetails: (trigger: HTMLButtonElement) => void; onMembers: (trigger: HTMLButtonElement) => void;
}) {
  const now = useNow();
  const { inline, drag } = useContext(SheetHost);
  const swipe = useSwipeUp(!inline && panel !== "members" ? drag : undefined, onDetails);
  const d = house.device;
  const online = d.online && now - d.lastSeenTs < 90;
  const band = bandStyle(house.reading.pm25);
  const me = be.me();
  const members = topMembers(house);
  const ppl = house.members.map((m) => house.people[m.personId]).filter(Boolean);
  const ringSize = Math.round(Math.min(236, Math.max(150, (typeof innerHeight === "number" ? innerHeight : 800) * 0.3)));
  const { outdoorPm25, tempC, rh } = house.reading;
  const outdoorLabel = be.mock ? "ฝุ่นข้างนอก" : <>
    ฝุ่นข้างนอก: ค่าประมาณ กรุงเทพฯ จาก <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline">Open-Meteo</a>
  </>;
  const metrics = [
    { label: "อุณหภูมิ", value: tempC, unit: "°C" },
    { label: "ความชื้น", value: rh, unit: "%" },
  ];
  const [sent, setSent] = useState<{ mode: FanMode; seenAtSend: number; writtenAt: number } | null>(null);
  const [fanErr, setFanErr] = useState<"failed" | "silent" | null>(null);
  const fan = useCommand(be, house.id, "fan");
  const pending = sent?.mode ?? null;
  const fanNote = pending ? (pending === "auto" ? "รอข้อมูลจากเครื่อง" : "รอเครื่องยืนยัน") : FAN_NOTE[d.fanMode];
  const setFan = (mode: FanMode) => {
    if (!online) return;
    setFanErr(null);
    void fan.run(async () => {
      try {
        // device time against device time, so a wrong phone clock cannot matter
        const seenAtSend = d.lastSeenTs;
        await be.setFan(house.id, mode);
        reportFetch(true);
        setSent({ mode, seenAtSend, writtenAt: Date.now() });
      } catch {
        reportFetch(false);
        setSent(null);
        setFanErr("failed");
        setRetryMode(mode);
      }
    });
  };
  const [retryMode, setRetryMode] = useState<FanMode>("auto");
  useEffect(() => {
    if (!sent) return;
    const target = FAN_TARGET_PCT[sent.mode];
    const fresh = d.lastSeenTs > sent.seenAtSend && d.fanPct != null;
    // auto has no target so a fresh fan report only shows that the device is reporting
    const reported = fresh && (target === null || d.fanPct === target);
    const ack = commandAck(sent.writtenAt, now * 1000, be.mock ? d.fanMode === sent.mode : reported);
    if (ack === "confirmed") setSent(null);
    else if (ack === "silent") { setSent(null); setFanErr("silent"); setRetryMode(sent.mode); }
  }, [sent, now, be.mock, d.fanMode, d.lastSeenTs, d.fanPct]);

  const last = house.activity[0];
  const showAct = last && last.personId !== me.id && now - last.ts < 12;
  const who = last ? house.people[last.personId] : undefined;

  const hint = online ? hintFor(band, house.reading.pm25, outdoorPm25, !be.mock) : "ตรวจปลั๊กและ Wi-Fi ของเครื่อง";
  return (
    <section className="live-home relative flex h-full flex-col overflow-hidden" style={{ background: online ? band.bg : OFFLINE_BG, transition: "background 1s" }} aria-label="หน้าหลัก">
      <Airflow speed={online ? d.fanPct ?? 0 : 0} color={band.color} paused={paused} />
      <header className="live-header relative flex items-center justify-between px-5 pt-[max(16px,env(safe-area-inset-top))]">
        <div className="min-w-0 break-words">
          <p className="live-product mb-2 hidden text-[14px] text-ink-dim">พัดลมฟอกอากาศ</p>
          <h1 className="text-[17px] font-semibold leading-tight">{d.room}</h1>
          <p className="text-[13px] text-ink-dim">{house.name}</p>
        </div>
        <button onClick={(e) => onMembers(e.currentTarget)} aria-expanded={panel === "members"} aria-label={`สมาชิกในบ้าน ${house.members.length} คน`} className="panel-trigger flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-glass px-3">
          <span className="flex -space-x-1">{members.shown.map((m) => <Avatar key={m.personId} p={house.people[m.personId]} size={30} ring all={ppl} />)}</span>
          {members.more > 0 && <span aria-hidden className="grid min-h-[30px] min-w-[30px] place-items-center rounded-full bg-white/20 px-1.5 text-[13px] font-semibold tabular-nums">+{members.more}</span>}
          <Users size={16} aria-hidden />
        </button>
      </header>

      {!online && (
        <div role="status" className="live-offline relative mx-5 mt-3 flex items-center gap-2 rounded-xl bg-black/35 px-3 py-2 text-[14px]">
          <WifiOff size={16} aria-hidden /> เครื่องออฟไลน์ ค่าล่าสุด {timeAgo(house.reading.ts, now)}
        </div>
      )}

      <div className={`live-reading relative min-h-0 flex-1 pt-7 ${!be.mock && outdoorPm25 != null ? "overflow-y-auto" : "overflow-hidden"}`}>
        <Ring value={house.reading.pm25} color={band.color} dim={!online} size={ringSize} />
        <h2 className="mt-3 text-center text-[24px] font-semibold">{online ? band.word : "ไม่มีสัญญาณ"}</h2>
        {hint && <p className="mx-8 mt-1 text-center text-[16px] text-ink-dim">{hint}</p>}
        <div className="live-mobile-metrics mt-2 px-4 text-center text-[13px] text-ink-dim">
          <p>{be.mock && outdoorPm25 != null ? `ฝุ่นข้างนอก ${Math.round(outdoorPm25)} · ` : ""}{tempC != null ? tempC.toFixed(0) : "–"}° · ชื้น {rh == null ? "–" : Math.round(rh)}%</p>
          {!be.mock && outdoorPm25 != null && <p className="mt-1">{outdoorLabel} <span className="whitespace-nowrap tabular-nums">{Math.round(outdoorPm25)} µg/m³</span></p>}
        </div>
      </div>

      <dl className="live-metrics relative mx-5 hidden gap-2">
        {outdoorPm25 != null && (
          <div className="live-outdoor-metric min-w-0 rounded-xl border border-glass-line bg-black/15 px-3 py-2">
            <dt className="text-[13px] text-ink-dim">{outdoorLabel}</dt>
            <dd className="text-[20px] font-semibold tabular-nums">{Math.round(outdoorPm25)} <span className="text-[12px] font-normal text-ink-dim">µg/m³</span></dd>
          </div>
        )}
        {metrics.map(({ label, value, unit }) => (
          <div key={label} className="min-w-0 rounded-xl border border-glass-line bg-black/15 px-3 py-2">
            <dt className="text-[13px] text-ink-dim">{label}</dt>
            <dd className="text-[20px] font-semibold tabular-nums">{value == null ? "–" : Math.round(value)} <span className="text-[12px] font-normal text-ink-dim">{unit}</span></dd>
          </div>
        ))}
      </dl>

      <AnimatePresence>
        {showAct && who && (
          <motion.div key={last.id} initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }} role="status"
            className="live-activity relative mx-5 mb-2 flex items-center gap-2 rounded-xl bg-black/40 px-3 py-2 text-[14px]">
            <Avatar p={who} size={24} all={ppl} /> {who.name} {last.text}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="live-fan relative px-5">
        {fanErr && <ActionToast text={fanErr === "silent" ? "เครื่องยังไม่ตอบ" : "ส่งคำสั่งไม่สำเร็จ"} onRetry={() => setFan(retryMode)} onHide={() => setFanErr(null)} hideAfterMs={10000} />}
        <Card className="fan-card">
          <div className="fan-heading mb-3 flex items-baseline justify-between">
            <span className="text-[16px] font-semibold">พัดลม</span>
            <span className="text-[14px] text-ink-dim tabular-nums">{online ? `${d.fanPct == null ? "–" : Math.round(d.fanPct) + "%"} · ${fanNote}` : "ไม่ทราบสถานะ"}</span>
          </div>
          <Seg label="โหมดพัดลม" value={online ? pending ?? d.fanMode : null} options={FAN} disabled={!online || fan.status === "pending" || !!sent} onChange={setFan} />
          {!online && <p className="mt-2 text-[13px] text-ink-dim">ปรับพัดลมไม่ได้ขณะเครื่องออฟไลน์</p>}
        </Card>
      </div>

      <button data-details-trigger {...swipe} onPointerDown={(e) => { preloadDetails(); swipe.onPointerDown(e); }} onClick={(e) => onDetails(e.currentTarget)} aria-expanded={panel === "details"} className="panel-trigger live-details relative mx-auto mt-2 flex min-h-12 touch-none items-center gap-1 px-6 pb-[max(10px,env(safe-area-inset-bottom))] text-[15px] text-ink-dim max-[743px]:w-full max-[743px]:justify-center max-[743px]:pt-3">
        <ChevronUp className="live-chevron-up" size={18} aria-hidden /><ChevronRight className="live-chevron-right hidden" size={18} aria-hidden /> รายละเอียด
      </button>
    </section>
  );
}
