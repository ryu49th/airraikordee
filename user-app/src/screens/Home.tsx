import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronUp, WifiOff, Users } from "lucide-react";
import type { Backend, FanMode, House } from "../lib/backend";
import { useNow } from "../lib/useHouse";
import { Ring } from "../ui/Ring";
import { Airflow } from "../ui/Airflow";
import { Avatar, Seg, Card, timeAgo } from "../ui/kit";
import { topMembers } from "../lib/members";
import { bandStyle, hintFor, OFFLINE_BG } from "../ui/theme";

const FAN: { id: FanMode; label: string }[] = [{ id: "quiet", label: "เงียบ" }, { id: "auto", label: "อัตโนมัติ" }, { id: "strong", label: "แรง" }];
const FAN_NOTE: Record<FanMode, string> = { auto: "ปรับเองตามฝุ่น", quiet: "ลมเบา เสียงเงียบ", strong: "ลมแรงสุด" };

export function Home({ be, house, paused, onDetails, onMembers }: { be: Backend; house: House; paused: boolean; onDetails: () => void; onMembers: () => void }) {
  const now = useNow();
  const d = house.device;
  const online = d.online && now - d.lastSeenTs < 90;
  const band = bandStyle(house.reading.pm25);
  const me = be.me();
  const ppl = house.members.map((m) => house.people[m.personId]).filter(Boolean);
  const ringSize = Math.round(Math.min(236, Math.max(150, (typeof innerHeight === "number" ? innerHeight : 800) * 0.3)));
  const [pending, setPending] = useState<FanMode | null>(null);
  const [fanErr, setFanErr] = useState(false);
  useEffect(() => setPending(null), [d.fanMode]);
  const setFan = (m: FanMode) => { setPending(m); setFanErr(false); be.setFan(house.id, m).catch(() => { setPending(null); setFanErr(true); }); };

  const last = house.activity[0];
  const showAct = last && last.personId !== me.id && now - last.ts < 12;
  const who = last ? house.people[last.personId] : undefined;

  return (
    <section className="relative flex h-full flex-col overflow-hidden" style={{ background: online ? band.bg : OFFLINE_BG, transition: "background 1s" }} aria-label="หน้าหลัก">
      <Airflow speed={online ? d.fanPct ?? 0 : 0} color={band.color} paused={paused} />
      <header className="relative flex items-center justify-between px-5 pt-[max(16px,env(safe-area-inset-top))]">
        <div>
          <h1 className="text-[17px] font-semibold leading-tight">{d.room}</h1>
          <p className="text-[13px] text-ink-dim">{house.name}</p>
        </div>
        {be.multi && <button onClick={onMembers} aria-label={`สมาชิกในบ้าน ${house.members.length} คน`} className="flex min-h-11 items-center gap-2 rounded-full bg-glass px-3">
          <span className="flex -space-x-1">{topMembers(house).shown.map((m) => <Avatar key={m.personId} p={house.people[m.personId]} size={30} ring all={ppl} />)}</span>
          {topMembers(house).more > 0 && <span aria-hidden className="grid min-h-[30px] min-w-[30px] place-items-center rounded-full bg-white/20 px-1.5 text-[13px] font-semibold tabular-nums">+{topMembers(house).more}</span>}
          <Users size={16} aria-hidden />
        </button>}
      </header>

      {!online && (
        <div role="status" className="relative mx-5 mt-3 flex items-center gap-2 rounded-xl bg-black/35 px-3 py-2 text-[14px]">
          <WifiOff size={16} aria-hidden /> เครื่องออฟไลน์ ค่าล่าสุด {timeAgo(house.reading.ts, now)}
        </div>
      )}

      <div className="relative mt-3 min-h-0 flex-1 overflow-hidden">
        <Ring value={house.reading.pm25} color={band.color} dim={!online} size={ringSize} />
        <h2 className="mt-3 text-center text-[24px] font-semibold">{online ? band.word : "ไม่มีสัญญาณ"}</h2>
        <p className="mx-8 mt-1 text-center text-[16px] text-ink-dim">{online ? hintFor(band, house.reading.pm25, house.reading.outdoorPm25) : "ตรวจปลั๊กและ Wi-Fi ของเครื่อง"}</p>
        <p className="mt-2 text-center text-[13px] text-ink-dim">{house.reading.outdoorPm25 != null ? `ฝุ่นข้างนอก ${Math.round(house.reading.outdoorPm25)} · ` : ""}{house.reading.tempC != null ? house.reading.tempC.toFixed(0) : "–"}° · ชื้น {house.reading.rh == null ? "–" : Math.round(house.reading.rh)}%</p>
      </div>

      <AnimatePresence>
        {showAct && who && (
          <motion.div key={last.id} initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }} role="status"
            className="relative mx-5 mb-2 flex items-center gap-2 rounded-xl bg-black/40 px-3 py-2 text-[14px]">
            <Avatar p={who} size={24} all={ppl} /> {who.name} {last.text}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="relative px-5">
        <Card>
          <div className="mb-3 flex items-baseline justify-between">
            <span className="text-[16px] font-semibold">พัดลม</span>
            <span className="text-[14px] text-ink-dim tabular-nums">{online ? `${d.fanPct == null ? "–" : Math.round(d.fanPct) + "%"} · ${FAN_NOTE[pending ?? d.fanMode]}` : "ไม่ทราบสถานะ"}</span>
          </div>
          <Seg label="โหมดพัดลม" value={online ? pending ?? d.fanMode : null} options={FAN} disabled={!online} onChange={setFan} />
          {!online && <p className="mt-2 text-[13px] text-ink-dim">ปรับพัดลมไม่ได้ขณะเครื่องออฟไลน์</p>}
          {fanErr && <p role="alert" className="mt-2 text-[13px] text-danger">ส่งคำสั่งไม่สำเร็จ ลองใหม่อีกครั้ง</p>}
        </Card>
      </div>

      <button onClick={onDetails} className="relative mx-auto mt-2 flex min-h-12 items-center gap-1 px-6 pb-[max(10px,env(safe-area-inset-bottom))] text-[15px] text-ink-dim">
        <ChevronUp size={18} aria-hidden /> รายละเอียด
      </button>
    </section>
  );
}
