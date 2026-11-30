import { useEffect, useState } from "react";
import { X, Copy, UserMinus, Crown, LogOut } from "lucide-react";
import type { Backend, House } from "../lib/backend";
import { BackendError } from "../lib/backend";
import { Avatar, Card, timeAgo } from "../ui/kit";
import { useNow } from "../lib/useHouse";

export function Members({ be, house, onClose, onLeft }: { be: Backend; house: House; onClose: () => void; onLeft: () => void }) {
  const now = useNow();
  const me = be.me();
  const mine = house.members.find((m) => m.personId === me.id);
  const owner = mine?.role === "owner";
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const run = async (f: () => Promise<unknown>) => { setErr(null); try { await f(); } catch (e) { setErr(e instanceof BackendError ? e.message : "ทำไม่สำเร็จ ลองใหม่"); } };
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const left = house.invite ? Math.max(0, house.invite.expiresTs - now) : 0;
  const inv = house.invite && left > 0 ? house.invite : null;
  return (
    <div role="dialog" aria-modal="true" aria-label="สมาชิกในบ้าน" className="absolute inset-0 z-20 flex flex-col bg-[#101a24]">
      <header className="flex items-center justify-between px-5 pt-[max(14px,env(safe-area-inset-top))]">
        <h2 className="text-[18px] font-semibold">สมาชิกในบ้าน</h2>
        <button autoFocus onClick={onClose} aria-label="ปิด" className="grid size-11 place-items-center rounded-full bg-glass"><X size={20} /></button>
      </header>
      <div className="scroll-y flex-1 space-y-4 px-5 pb-8 pt-4">
        <Card>
          {house.members.map((m) => {
            const p = house.people[m.personId];
            return (
              <div key={m.personId} className="flex min-h-14 items-center gap-3 border-b border-glass-line py-2 last:border-0">
                <Avatar p={p} size={36} />
                <div className="flex-1"><div className="text-[16px]">{p.name}{p.id === me.id && <span className="text-ink-dim"> (คุณ)</span>}</div>
                  <div className="text-[13px] text-ink-dim">{m.role === "owner" ? "เจ้าของ" : "สมาชิก"} · เข้าร่วม {timeAgo(m.joinedTs, now)}</div></div>
                {owner && p.id !== me.id && (
                  <>
                    <button aria-label={`โอนความเป็นเจ้าของให้ ${p.name}`} onClick={() => run(() => be.transferOwner(house.id, p.id))} className="grid size-11 place-items-center rounded-full text-ink-dim"><Crown size={18} /></button>
                    <button aria-label={`เชิญ ${p.name} ออก`} onClick={() => run(() => be.removeMember(house.id, p.id))} className="grid size-11 place-items-center rounded-full text-[#ef6a5b]"><UserMinus size={18} /></button>
                  </>
                )}
              </div>
            );
          })}
        </Card>
        {owner && (
          <Card>
            <p className="text-[16px] font-semibold">เชิญคนในบ้าน</p>
            {inv ? (
              <>
                <div className="my-3 text-center text-[34px] font-light tracking-[0.25em] tabular-nums" aria-label={"รหัสเชิญ " + inv.code.split("").join(" ")}>{inv.code}</div>
                <p className="text-center text-[13px] text-ink-dim">ใช้ได้อีก {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} นาที · ให้เพื่อนในบ้านกรอกในแอป</p>
                <button onClick={() => { navigator.clipboard?.writeText(inv.code); setCopied(true); setTimeout(() => setCopied(false), 1500); }} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-glass-line"><Copy size={16} /> {copied ? "คัดลอกแล้ว" : "คัดลอกรหัส"}</button>
              </>
            ) : <button onClick={() => run(() => be.createInvite(house.id))} className="mt-3 min-h-11 w-full rounded-full bg-white font-semibold text-[#12222e]">สร้างรหัสเชิญ</button>}
          </Card>
        )}
        <Card>
          <p className="mb-2 text-[16px] font-semibold">ความเคลื่อนไหว</p>
          {house.activity.length === 0 && <p className="text-[14px] text-ink-dim">ยังไม่มี</p>}
          {house.activity.slice(0, 8).map((a) => (
            <div key={a.id} className="flex items-center gap-2 py-1.5 text-[14px]"><Avatar p={house.people[a.personId]} size={20} /><span className="flex-1">{house.people[a.personId]?.name} {a.text}</span><span className="text-[12px] text-ink-dim">{timeAgo(a.ts, now)}</span></div>
          ))}
        </Card>
        {err && <p role="alert" className="text-[14px] text-[#ef6a5b]">{err}</p>}
        <button onClick={() => run(async () => { await be.leaveHouse(house.id); onLeft(); })} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-glass-line text-[#ef6a5b]"><LogOut size={16} /> ออกจากบ้านนี้</button>
      </div>
    </div>
  );
}
