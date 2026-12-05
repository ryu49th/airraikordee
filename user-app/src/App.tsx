import { useEffect, useMemo, useState } from "react";
import { DEMO_CODE, PEOPLE, World, mockBackend } from "./lib/world";
import { AppRoot } from "./AppRoot";
import { LineChat } from "./line/LineChat";

const q = new URLSearchParams(location.search);

function Phone({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div className="shrink-0">
      <p className="mb-2 text-center text-[14px] text-ink-dim">{label}</p>
      <div className="relative h-[760px] w-[384px] overflow-hidden rounded-[36px] border-[6px] border-[#2b3540] bg-black">{children}</div>
    </div>
  );
}

export default function App() {
  const world = useMemo(() => {
    const w = new World();
    if (q.get("seed") === "home") w.createHouse("p-mai", DEMO_CODE, "ห้องนั่งเล่น");
    return w;
  }, []);
  useEffect(() => () => world.stop(), [world]);
  const mai = useMemo(() => mockBackend(world, "p-mai"), [world]);
  const mom = useMemo(() => mockBackend(world, "p-mom"), [world]);
  const [who, setWho] = useState<"p-mai" | "p-mom">("p-mai");
  const view = q.get("view");

  if (view === "app") return <div className="mx-auto h-full max-w-[480px]"><AppRoot be={mai} /></div>;
  if (view === "line") return <div className="mx-auto h-full max-w-[480px]"><LineChat be={mai} /></div>;

  const wide = typeof matchMedia === "function" && matchMedia("(min-width: 900px)").matches;
  return (
    <main className="min-h-full bg-[#0b1118] px-4 py-6">
      <header className="mx-auto mb-5 flex max-w-[860px] flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-[20px] font-semibold">AirRaiKorDee · โหมดจำลอง</h1><p className="text-[14px] text-ink-dim">คนสองคนในบ้านเดียว เปลี่ยนค่าฝั่งหนึ่ง อีกฝั่งเห็นสด</p></div>
        <div className="flex gap-2">
          <button onClick={() => world.cook()} className="min-h-11 rounded-full border border-glass-line px-4 text-[15px]">จำลอง: ทำอาหาร</button>
          <button onClick={() => { const h = [...world.houses.values()][0]; if (h) world.setOnline(h.id, !h.device.online); }} className="min-h-11 rounded-full border border-glass-line px-4 text-[15px]">จำลอง: เครื่องหลุด/กลับมา</button>
        </div>
      </header>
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
