import { Suspense, lazy } from "react";
import { X } from "lucide-react";
import type { Backend, House } from "../lib/backend";
import type { DetailsTab } from "../lib/layout";
import { Sheet } from "../ui/Sheet";
import type { Detach } from "./DetachDevice";

const load = () => import("./Details");
const Details = lazy(load);
export const preloadDetails = () => { load().catch(() => {}); };

export function DetailsSheet({ be, house, initialTab, onClose, onDetach }: { be: Backend; house: House; initialTab?: DetailsTab; onClose: () => void; onDetach: Detach }) {
  return (
    <Sheet swipeToOpen label="รายละเอียด" onClose={onClose}>
      <header className="flex items-center justify-between px-5 pt-[max(14px,env(safe-area-inset-top))]">
        <h2 className="min-w-0 break-words text-[18px] font-semibold">
          <span className="details-room">{house.device.room}</span>
          <span className="details-title hidden">รายละเอียด</span>
        </h2>
        <button onClick={onClose} aria-label="ปิดรายละเอียด" className="panel-close grid size-11 place-items-center rounded-full bg-glass"><X size={20} /></button>
      </header>
      <Suspense fallback={<div role="status" className="grid min-h-0 flex-1 place-items-center text-ink-dim">กำลังโหลด…</div>}>
        <Details be={be} house={house} initialTab={initialTab} onDetach={onDetach} />
      </Suspense>
    </Sheet>
  );
}
