import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { MotionConfig } from "framer-motion";
import type { Backend, House } from "./lib/backend";
import { useHouse } from "./lib/useHouse";
import { Register } from "./screens/Register";
import type { Route } from "./lib/route";
import { Home } from "./screens/Home";
import { Members } from "./screens/Members";
import { SheetHost } from "./ui/Sheet";

const Details = lazy(() => import("./screens/Details"));
const shell = "grid h-full place-items-center px-8 text-center bg-[#13222f] text-ink-dim";

function Notice({ title, text, action, onAction }: { title: string; text: string; action: string; onAction: () => void }) {
  return (
    <div className={shell} role="alert">
      <div><h1 className="text-[22px] font-semibold text-ink">{title}</h1><p className="mt-2 text-[16px]">{text}</p>
        <button onClick={onAction} className="mt-6 min-h-12 rounded-full bg-white px-8 text-[16px] font-semibold text-[#12222e]">{action}</button></div>
    </div>
  );
}

export function AppRoot({ be, modal = true, start = null }: { be: Backend; modal?: boolean; start?: Route }) {
  const [adding, setAdding] = useState(start === "add");
  const [houseId, setHouseId] = useState<string | null | undefined>(undefined);
  const [loadErr, setLoadErr] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [sheet, setSheet] = useState<null | "details" | "members">(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const leaving = useRef(false);   // our own leave also makes the listener say "denied": that is not "removed"
  const { house, error } = useHouse(be, houseId ?? null);
  const load = useCallback(() => { setLoadErr(false); setHouseId(undefined); be.houses().then((l) => setHouseId(l[0]?.id ?? null), () => setLoadErr(true)); }, [be]);
  useEffect(load, [load]);
  useEffect(() => { if (error?.code === "denied" && !leaving.current) { setRemoved(true); setSheet(null); setHouseId(null); } }, [error]);
  useEffect(() => { leaving.current = false; }, [houseId]);   // cleared only after the old listener is gone
  useEffect(() => { if (!house && houseId) { const t = setTimeout(() => setLoadErr(true), 12000); return () => clearTimeout(t); } }, [house, houseId]);

  return (
    <MotionConfig reducedMotion="user">
      {loadErr || (error && error.code !== "denied") ? <Notice title="เชื่อมต่อไม่ได้" text="ตรวจอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง" action="ลองใหม่" onAction={load} />
        : houseId === undefined ? <div className={shell}>กำลังเปิด…</div>
        : adding ? <Register be={be} initial={houseId ? "code" : "login"} onCancel={houseId ? () => setAdding(false) : undefined} onDone={(h: House) => { setAdding(false); setHouseId(h.id); }} />
        : houseId === null ? (removed ? <Notice title="คุณไม่ได้อยู่ในบ้านนี้แล้ว" text="เจ้าของเชิญคุณออก ถ้าเป็นความผิดพลาด ขอรหัสเชิญใหม่จากเจ้าของ" action="ตกลง" onAction={() => setRemoved(false)} />
            : <Register be={be} onDone={(h: House) => setHouseId(h.id)} />)
        : !house ? <div className={shell}>กำลังโหลดข้อมูล…</div>
        : (
          <SheetHost.Provider value={{ el: host, modal }}><div ref={setHost} className="relative h-full overflow-hidden">
            <Home be={be} house={house} paused={sheet !== null} onDetails={() => setSheet("details")} onMembers={() => setSheet("members")} />
            {sheet === "details" && <Suspense fallback={null}><Details be={be} house={house} onClose={() => setSheet(null)} /></Suspense>}
            {sheet === "members" && <Members be={be} house={house} onClose={() => setSheet(null)} onLeaving={(v) => { leaving.current = v; }} onLeft={() => { setSheet(null); setHouseId(null); }} />}
          </div></SheetHost.Provider>
        )}
    </MotionConfig>
  );
}
