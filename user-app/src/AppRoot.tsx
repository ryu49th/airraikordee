import { useEffect, useState } from "react";
import type { Backend, House } from "./lib/backend";
import { useHouse } from "./lib/useHouse";
import { Register } from "./screens/Register";
import { Home } from "./screens/Home";
import { Details } from "./screens/Details";
import { Members } from "./screens/Members";

export function AppRoot({ be }: { be: Backend }) {
  const [houseId, setHouseId] = useState<string | null | undefined>(undefined);
  const [sheet, setSheet] = useState<null | "details" | "members">(null);
  const house = useHouse(be, houseId ?? null);
  useEffect(() => { be.houses().then((l) => setHouseId(l[0]?.id ?? null)); }, [be]);

  if (houseId === undefined) return <div className="grid h-full place-items-center bg-[#13222f] text-ink-dim">กำลังเปิด…</div>;
  if (houseId === null) return <Register be={be} onDone={(h: House) => setHouseId(h.id)} />;
  if (!house) return <div className="grid h-full place-items-center bg-[#13222f] text-ink-dim">กำลังโหลดข้อมูล…</div>;
  // a person who was removed by the owner loses access: the listener still fires, so check membership
  if (!house.members.some((m) => m.personId === be.me().id)) { queueMicrotask(() => setHouseId(null)); return null; }
  return (
    <div className="relative h-full overflow-hidden">
      <Home be={be} house={house} onDetails={() => setSheet("details")} onMembers={() => setSheet("members")} />
      {sheet === "details" && <Details be={be} house={house} onClose={() => setSheet(null)} />}
      {sheet === "members" && <Members be={be} house={house} onClose={() => setSheet(null)} onLeft={() => { setSheet(null); setHouseId(null); }} />}
    </div>
  );
}
