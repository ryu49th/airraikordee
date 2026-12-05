import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Menu, X, Send } from "lucide-react";
import type { Backend, House } from "../lib/backend";
import { activeDeviceOf } from "../lib/activeDevice";
import { AppRoot } from "../AppRoot";
import { bandStyle } from "../ui/theme";
import { useNow } from "../lib/useHouse";

type Msg = { id: number; from: "bot" | "me"; text?: string; flex?: { title: string; body: string; color: string } };

export function LineChat({ be, modal = true }: { be: Backend; modal?: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>([{ id: 1, from: "bot", text: "สวัสดีครับ ยินดีต้อนรับสู่ AirRaiKorDee แตะเมนูด้านล่างเพื่อลงทะเบียนเครื่องของคุณ" }]);
  const [liff, setLiff] = useState(false);
  const [menu, setMenu] = useState(true);
  const [text, setText] = useState("");
  const [hid, setHid] = useState<string | null>(null);
  const [house, setHouse] = useState<House | null>(null);
  const seq = useRef(10);
  const end = useRef<HTMLDivElement>(null);
  const push = (m: Omit<Msg, "id">) => setMsgs((x) => [...x, { ...m, id: seq.current++ }]);
  const now = useNow(3000);

  useEffect(() => {
    let active = true;
    activeDeviceOf(be).then((device) => {
      if (active) setHid(device.status === "found" ? device.id : null);
    }, () => { if (active) setHid(null); });
    return () => { active = false; };
  }, [be, liff]);
  useEffect(() => (hid ? be.watchHouse(hid, setHouse) : undefined), [be, hid]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs]);

  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!hid) return;
    be.alerts(hid).then((rows) => rows.forEach((a) => {
      if (seen.current.has(a.id) || now - a.ts > 120) return;
      seen.current.add(a.id);
      push({ from: "bot", flex: { title: a.title, body: a.text, color: a.level === "bad" ? "#ef6a5b" : "#f0a04b" } });
    }));
  }, [now, hid]);

  const ask = (q: string) => {
    push({ from: "me", text: q });
    setTimeout(() => {
      const r = house?.reading.pm25;
      if (!house || r == null) return push({ from: "bot", text: "ยังไม่มีเครื่องที่ลงทะเบียน แตะ ลงทะเบียนอุปกรณ์ ที่เมนูได้เลยครับ" });
      const b = bandStyle(r);
      push({ from: "bot", text: `${house.device.room} ตอนนี้ฝุ่น ${Math.round(r)} µg/m³ (${b.word})${b.hint && ` ${b.hint}`}${house.device.fanPct == null ? "" : ` พัดลมอยู่ที่ ${Math.round(house.device.fanPct)}%`}` });
    }, 700);
  };
  const cells = [
    { label: hid ? "เปิดแอป" : "ลงทะเบียนอุปกรณ์", do: () => setLiff(true) },
    hid ? { label: "ฝุ่นตอนนี้", do: () => ask("ฝุ่นตอนนี้") } : { label: "เปิดแอป", do: () => setLiff(true) },
    { label: "ถามผู้ช่วย", do: () => { setMenu(false); } },
    { label: "วิธีใช้", do: () => { push({ from: "me", text: "วิธีใช้" }); push({ from: "bot", text: "1) แตะ ลงทะเบียนอุปกรณ์ 2) สแกน QR ใต้เครื่อง 3) ตั้งชื่อสถานที่และห้อง หรือข้าม แล้วใช้งานได้เลย เชิญคนในบ้านได้ที่หน้า สมาชิก" }); } },
  ];
  return (
    <div className="relative flex h-full flex-col bg-[#8c9bb0]" aria-label="แชต LINE (จำลอง)">
      <header className="flex h-12 items-center gap-3 bg-[#1f2630] px-3 text-white">
        <ArrowLeft size={20} aria-hidden /><span className="flex-1 text-[16px] font-semibold">AirRaiKorDee</span><Menu size={20} aria-hidden />
      </header>
      <div className="scroll-y flex-1 space-y-3 px-3 py-4">
        {msgs.map((m) => m.from === "me" ? (
          <div key={m.id} className="flex justify-end"><div className="max-w-[78%] rounded-2xl bg-[#8be07c] px-3 py-2 text-[15px] text-[#10202c]">{m.text}</div></div>
        ) : m.flex ? (
          <div key={m.id} className="max-w-[85%] overflow-hidden rounded-2xl bg-white text-[#10202c]">
            <div className="h-2" style={{ background: m.flex.color }} />
            <div className="p-3"><div className="text-[16px] font-semibold">{m.flex.title}</div><div className="text-[14px] text-[#4a5563]">{m.flex.body}</div>
              <button onClick={() => setLiff(true)} className="mt-3 min-h-11 w-full rounded-full bg-[#173a52] text-[15px] font-semibold text-white">เปิดแอป</button></div>
          </div>
        ) : (
          <div key={m.id} className="max-w-[80%] rounded-2xl bg-white px-3 py-2 text-[15px] text-[#10202c]">{m.text}</div>
        ))}
        <div ref={end} />
      </div>
      {menu ? (
        <nav aria-label="เมนูหลัก" className="grid grid-cols-2 gap-px bg-[#c5ccd6]">
          {cells.map((c) => <button key={c.label} onClick={c.do} className="min-h-[72px] bg-[#f4f6f9] text-[16px] font-semibold text-[#173a52]">{c.label}</button>)}
        </nav>
      ) : (
        <form className="flex items-center gap-2 bg-[#f4f6f9] p-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { ask(text.trim()); setText(""); } }}>
          <button type="button" aria-label="เปิดเมนู" onClick={() => setMenu(true)} className="grid size-11 place-items-center text-[#173a52]"><Menu size={20} /></button>
          <input aria-label="พิมพ์ข้อความ" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="ถามเรื่องอากาศในห้อง" className="min-h-11 flex-1 rounded-full bg-white px-4 text-[16px] text-[#10202c]" />
          <button aria-label="ส่ง" className="grid size-11 place-items-center text-[#173a52]"><Send size={20} /></button>
        </form>
      )}
      {liff && (
        <div className="absolute inset-x-0 bottom-0 top-8 z-30 flex flex-col overflow-hidden rounded-t-2xl bg-[#0b1118] shadow-2xl" role="dialog" aria-label="AirRaiKorDee">
          <div className="flex h-11 items-center justify-between bg-[#1f2630] px-3 text-white"><span className="text-[14px]">AirRaiKorDee</span>
            <button autoFocus onClick={() => setLiff(false)} aria-label="ปิดแอป" className="grid size-11 place-items-center"><X size={18} /></button></div>
          <div className="min-h-0 flex-1"><AppRoot be={be} modal={modal} phone /></div>
        </div>
      )}
    </div>
  );
}
