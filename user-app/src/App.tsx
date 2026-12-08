import { useEffect, useMemo, useState } from "react";
import { DEMO_CODE, PEOPLE, World, mockBackend } from "./lib/world";
import { AppRoot } from "./AppRoot";
import { LineChat } from "./line/LineChat";
import { StatesDemo } from "./ui/StatesDemo";
import { startLiff, type LiffState } from "./lib/liff";
import { routeOf, type Route } from "./lib/route";
import type { Backend } from "./lib/backend";
import { duration, onOff, simChips, simState, toggleCooking, toggleOnline, type SimState } from "./lib/sim";

const q = new URLSearchParams(location.search);

function SimSwitch({ label, on, onClick, onText, offText }: { label: string; on: boolean; onClick: () => void; onText?: string; offText?: string }) {
  return (
    <button role="switch" aria-checked={on} onClick={onClick}
      className={"flex min-h-11 items-center gap-3 rounded-full border px-4 text-[15px] " + (on ? "border-[#5fd4a0] bg-[#5fd4a0] font-semibold text-[#0b1118]" : "border-glass-line text-ink")}>
      <span>{label}</span>
      <span className={"rounded-full px-2 py-0.5 text-[13px] " + (on ? "bg-[#0b1118] text-[#5fd4a0]" : "bg-white/15 text-ink")}>{on ? (onText ?? onOff(true)) : (offText ?? onOff(false))}</span>
    </button>
  );
}

function SimControls({ world, sim, refresh }: { world: World; sim: SimState; refresh: () => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <SimSwitch label="จำลอง: ทำอาหาร" on={sim.cooking} onClick={() => { toggleCooking(world); refresh(); }} />
      <SimSwitch label="จำลอง: เครื่องหลุด" on={!sim.online} onText={sim.offlineFor !== null ? "ออฟไลน์ " + duration(sim.offlineFor) : undefined} offText="ออนไลน์" onClick={() => { toggleOnline(world); refresh(); }} />
    </div>
  );
}

function Phone({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div className="shrink-0">
      <p className="mb-2 text-center text-[14px] text-ink-dim">{label}</p>
      <div className="relative h-[760px] w-[min(384px,calc(100vw-2rem))] overflow-hidden rounded-[36px] border-[6px] border-[#2b3540] bg-black">{children}</div>
    </div>
  );
}

function Entry({ be, route }: { be: Backend; route: Route }) {
  const [liff, setLiff] = useState<LiffState | null>(null);
  useEffect(() => { void startLiff(import.meta.env.VITE_LIFF_ID).then(setLiff); }, []);
  return (
    <div className="flex h-full flex-col">
      {liff && liff !== "line" && <p role="status" className="bg-[#e8d36a] px-3 py-1 text-center text-[13px] text-[#2a2200]">{liff === "failed" ? "เปิด LINE ไม่สำเร็จ กำลังแสดงข้อมูลตัวอย่าง" : "ไม่ได้เปิดใน LINE กำลังแสดงข้อมูลตัวอย่าง"}</p>}
      <div className="min-h-0 flex-1"><AppRoot be={be} start={route} phone={liff === "line"} /></div>
    </div>
  );
}

export default function App() {
  const world = useMemo(() => {
    const w = new World({ tickMs: 0 });
    const seed = q.get("seed");
    if (seed === "home" || seed === "fault") {
      const house = w.createHouse("p-mai", DEMO_CODE, "ห้องนั่งเล่น");
      if (seed === "fault") w.mutate(house.id, "p-mai", null, (h) => { if (h.device.charger) h.device.charger.mode = "FAULT"; });
    }
    return w;
  }, []);
  useEffect(() => {
    const timer = setInterval(() => world.tick(), 2000);
    return () => clearInterval(timer);
  }, [world]);
  const mai = useMemo(() => mockBackend(world, "p-mai"), [world]);
  const mom = useMemo(() => mockBackend(world, "p-mom"), [world]);
  const [who, setWho] = useState<"p-mai" | "p-mom">("p-mai");
  const view = q.get("view");
  const route = routeOf(location);
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const refreshSim = () => setTick((n) => n + 1);
  const sim = simState(world);
  const chips = simChips(sim);

  if (route) return <Entry be={mai} route={route} />;
  if (view === "app") return (
    <div className="flex h-full flex-col">
      {q.get("sim") === "1" && <div className="browser-sim mx-auto flex w-full max-w-[110rem] px-4 pt-3"><SimControls world={world} sim={sim} refresh={refreshSim} /></div>}
      <div className="min-h-0 flex-1"><AppRoot be={mai} /></div>
    </div>
  );
  if (view === "states") return <StatesDemo />;
  if (view === "line") return <div className="mx-auto h-full max-w-[480px]"><LineChat be={mai} /></div>;

  const wide = typeof matchMedia === "function" && matchMedia("(min-width: 900px)").matches;
  return (
    <main className="min-h-full bg-[#0b1118] px-4 py-6">
      <header className="mx-auto mb-5 flex max-w-[860px] flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-[20px] font-semibold">AirRaiKorDee · โหมดจำลอง</h1><p className="text-[14px] text-ink-dim">คนสองคนในบ้านเดียว เปลี่ยนค่าฝั่งหนึ่ง อีกฝั่งเห็นสด</p></div>
        <SimControls world={world} sim={sim} refresh={refreshSim} />
      </header>
      {chips.length > 0 && <div role="status" className="mx-auto mb-3 flex max-w-[860px] flex-wrap gap-2">{chips.map((c) => <span key={c} className="rounded-full bg-[#e8d36a] px-3 py-1 text-[14px] font-semibold text-[#2a2200]">{c}</span>)}</div>}
      {!wide && (
        <div role="tablist" aria-label="เลือกโทรศัพท์" className="mx-auto mb-3 flex max-w-[384px] rounded-full bg-glass p-1">
          {PEOPLE.slice(0, 2).map((p) => <button key={p.id} role="tab" aria-selected={who === p.id} onClick={() => setWho(p.id as "p-mai")} className={"min-h-11 flex-1 rounded-full " + (who === p.id ? "bg-white font-semibold text-[#12222e]" : "text-ink-dim")}>โทรศัพท์ของ{p.name}</button>)}
        </div>
      )}
      <div className="mx-auto flex max-w-[860px] flex-wrap justify-center gap-8">
        {(wide || who === "p-mai") && <Phone label="โทรศัพท์ของใหม่ (เจ้าของ)"><LineChat be={mai} modal={false} /></Phone>}
        {(wide || who === "p-mom") && <Phone label="โทรศัพท์ของแม่ (สมาชิก)"><LineChat be={mom} modal={false} /></Phone>}
      </div>
    </main>
  );
}
