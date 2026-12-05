import { useContext, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X, Copy, LogOut } from "lucide-react";
import type { Backend, House } from "../lib/backend";
import { BackendError } from "../lib/backend";
import { Avatar, Card, timeAgo } from "../ui/kit";
import { Sheet, SheetHost } from "../ui/Sheet";
import { useNow } from "../lib/useHouse";
import { filterMembers, SEARCH_FROM } from "../lib/members";

type Ask = { kind: "transfer" | "remove" | "leave"; pid: string };

export function Members({ be, house, onClose, onLeft, onLeaving }: { be: Backend; house: House; onClose: () => void; onLeft: () => void; onLeaving: (v: boolean) => void }) {
  const { inline } = useContext(SheetHost);
  const now = useNow();
  const me = be.me();
  const mine = house.members.find((m) => m.personId === me.id);
  const owner = mine?.role === "owner";
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<null | boolean>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [inviting, setInviting] = useState(false);
  const trig = useRef<HTMLElement | null>(null);
  const ask_ = (a: Ask) => (e: React.MouseEvent<HTMLElement>) => { trig.current = e.currentTarget; setAsk(a); };
  const closeBtn = useRef<HTMLButtonElement>(null);
  // focus goes back to the button that opened the confirm; if that button is gone (a removed member), to the sheet's close button
  const closeAsk = () => { setAsk(null); setTimeout(() => (trig.current?.isConnected ? trig.current : closeBtn.current)?.focus(), 0); };
  const [local, setLocal] = useState<{ code: string; expiresTs: number } | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (local) copyButton.current?.focus(); }, [local]);
  const run = async (f: () => Promise<unknown>) => { if (busy) return; setBusy(true); setErr(null); try { await f(); setMenu(null); } catch (e) { setErr(e instanceof BackendError ? e.message : "ทำไม่สำเร็จ ลองใหม่"); } finally { setBusy(false); } };
  const invite = house.invite ?? local;
  const left = invite ? Math.max(0, invite.expiresTs - now) : 0;
  const inv = invite && left > 0 ? invite : null;
  const nameOf = (pid: string) => house.people[pid]?.name ?? "";
  const ppl = house.members.map((m) => house.people[m.personId]).filter(Boolean);
  const hrs = Math.floor(left / 3600), mins = Math.floor((left % 3600) / 60);

  const confirmText = ask && (ask.kind === "transfer" ? { t: `ให้${nameOf(ask.pid)}เป็นเจ้าของแทน?`, d: "คุณจะเป็นสมาชิก เชิญหรือเชิญคนออกไม่ได้อีก", ok: "โอนความเป็นเจ้าของ" }
    : ask.kind === "remove" ? { t: `เชิญ${nameOf(ask.pid)}ออกจากบ้าน?`, d: `${nameOf(ask.pid)}จะดูและปรับเครื่องนี้ไม่ได้อีก จนกว่าจะได้รับเชิญใหม่`, ok: "เชิญออก" }
    : owner && house.members.length > 1 ? { t: "ออกจากบ้านไม่ได้ตอนนี้", d: "คุณเป็นเจ้าของ ตั้งเจ้าของคนใหม่ก่อน (กด จัดการ ที่ชื่อสมาชิก แล้วเลือก ให้เป็นเจ้าของ) จึงออกได้", ok: "" }
    : { t: "ออกจากบ้านนี้?", d: owner ? "คุณเป็นคนเดียวในบ้าน เครื่องจะถูกปลดออกจากบัญชีของคุณ" : "คุณจะไม่เห็นเครื่องนี้อีก จนกว่าจะได้รับเชิญใหม่", ok: "ออกจากบ้าน" });
  const doAsk = async () => {
    if (!ask) return;
    if (ask.kind === "transfer") await run(() => be.transferOwner(house.id, ask.pid));
    else if (ask.kind === "remove") await run(() => be.removeMember(house.id, ask.pid));
    else await run(async () => { onLeaving(true); try { await be.leaveHouse(house.id); } catch (e) { onLeaving(false); throw e; } onLeft(); });
    closeAsk();   // only a confirm returns focus to its opener; the invite button must not
  };

  const confirmButtons = confirmText && (
    <div className="mt-3 flex gap-2">
      <button autoFocus onClick={closeAsk} className="min-h-11 flex-1 rounded-full bg-white font-semibold text-[#12222e]">{confirmText.ok ? "ยกเลิก" : "เข้าใจแล้ว"}</button>
      {confirmText.ok && <button disabled={busy} onClick={doAsk} className="min-h-11 flex-1 rounded-full border border-danger text-[15px] font-semibold text-danger disabled:opacity-60">{confirmText.ok}</button>}
    </div>
  );

  return (
    <Sheet label="สมาชิกในบ้าน" onClose={onClose}>
      <header className="flex items-center justify-between px-5 pt-[max(14px,env(safe-area-inset-top))]">
        <h2 className="text-[18px] font-semibold">สมาชิกในบ้าน</h2>
        <button ref={closeBtn} onClick={onClose} aria-label="ปิด" className="panel-close grid size-11 place-items-center rounded-full bg-glass"><X size={20} /></button>
      </header>
      <div className="scroll-y flex-1 space-y-4 px-5 pb-8 pt-4">
        {house.members.length >= SEARCH_FROM && (
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="ค้นหาสมาชิก" placeholder="ค้นหาสมาชิก" className="min-h-11 w-full rounded-full border border-glass-line bg-transparent px-4 text-[16px]" />
        )}
        <Card>
          {filterMembers(house, q).length === 0 && <p className="py-3 text-[14px] text-ink-dim">ไม่พบสมาชิกที่ตรงกับคำค้น</p>}
          {filterMembers(house, q).map((m) => {
            const p = house.people[m.personId];
            const other = owner && p.id !== me.id;
            return (
              <div key={m.personId} className="border-b border-glass-line py-2 last:border-0">
                <div className="flex min-h-14 items-center gap-3">
                  <Avatar p={p} size={38} all={ppl} />
                  <div className="min-w-0 flex-1"><div className="break-words text-[16px] [overflow-wrap:anywhere]">{p.name}{p.id === me.id && <span className="text-ink-dim"> (คุณ)</span>}</div>
                    <div className="text-[13px] text-ink-dim">{m.role === "owner" ? "เจ้าของ" : "สมาชิก"} · เข้าร่วม {timeAgo(m.joinedTs, now)}</div></div>
                  {other && <button aria-expanded={menu === p.id} onClick={() => setMenu(menu === p.id ? null : p.id)} className="min-h-11 rounded-full border border-glass-line px-4 text-[14px]">จัดการ</button>}
                </div>
                {other && menu === p.id && (
                  <div className="mb-1 flex gap-2">
                    <button onClick={ask_({ kind: "transfer", pid: p.id })} className="min-h-11 flex-1 rounded-full border border-glass-line text-[14px]">ให้เป็นเจ้าของ</button>
                    <button onClick={ask_({ kind: "remove", pid: p.id })} className="min-h-11 flex-1 rounded-full border border-glass-line text-[14px] text-danger">เชิญออก</button>
                  </div>
                )}
              </div>
            );
          })}
        </Card>

        {confirmText && (inline ? (
          <Dialog.Root open onOpenChange={(open) => { if (!open) closeAsk(); }}>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-30 bg-black/60" />
              <Dialog.Content
                onEscapeKeyDown={(e) => { e.preventDefault(); closeAsk(); }}
                onCloseAutoFocus={(e) => e.preventDefault()}
                className="workspace-dialog fixed left-1/2 top-1/2 z-40 max-h-[90vh] w-[min(calc(100%-2rem),28rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-glass-line bg-[#182935] p-5">
                <Dialog.Title className="text-[16px] font-semibold">{confirmText.t}</Dialog.Title>
                <Dialog.Description className="mt-1 text-[14px] text-ink-dim">{confirmText.d}</Dialog.Description>
                {confirmButtons}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        ) : (
          <Card className="border-white/40">
            <p className="text-[16px] font-semibold">{confirmText.t}</p>
            <p className="mt-1 text-[14px] text-ink-dim">{confirmText.d}</p>
            {confirmButtons}
          </Card>
        ))}

        {owner && (
          <Card>
            <p className="text-[16px] font-semibold">เชิญคนในบ้าน</p>
            {inv ? (
              <>
                <div className="my-3 text-center text-[34px] font-light tracking-[0.25em] tabular-nums" aria-label={"รหัสเชิญ " + inv.code.split("").join(" ")}>{inv.code}</div>
                <p className="text-center text-[13px] text-ink-dim">ใช้ได้อีก {hrs > 0 ? `${hrs} ชม. ` : ""}{mins} นาที · ให้คนในบ้านกรอกในแอป</p>
                <button ref={copyButton} onClick={async () => { try { await navigator.clipboard.writeText(inv.code); setCopied(true); } catch { setCopied(false); } setTimeout(() => setCopied(null), 2000); }} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-glass-line"><Copy size={16} aria-hidden /> {copied === true ? "คัดลอกแล้ว" : copied === false ? "คัดลอกไม่ได้ จดรหัสนี้ไว้" : "คัดลอกรหัส"}</button>
              </>
            ) : <button disabled={busy} onClick={() => { setInviting(true); run(async () => setLocal(await be.createInvite(house.id))).finally(() => setInviting(false)); }} className="mt-3 min-h-11 w-full rounded-full bg-white font-semibold text-[#12222e] disabled:opacity-60">{inviting ? "กำลังสร้าง…" : "สร้างรหัสเชิญ"}</button>}
          </Card>
        )}
        <Card>
          <p className="mb-2 text-[16px] font-semibold">ความเคลื่อนไหว</p>
          {house.activity.length === 0 && <p className="text-[14px] text-ink-dim">ยังไม่มี</p>}
          {house.activity.slice(0, 8).map((a) => (
            <div key={a.id} className="flex items-center gap-2 py-1.5 text-[14px]">{house.people[a.personId] && <Avatar p={house.people[a.personId]} size={22} all={ppl} />}<span className="flex-1">{nameOf(a.personId) || a.name || ""} {a.text}</span><span className="text-[12px] text-ink-dim">{timeAgo(a.ts, now)}</span></div>
          ))}
        </Card>
        {err && <p role="alert" className="text-[14px] text-danger">{err}</p>}
        <button onClick={ask_({ kind: "leave", pid: me.id })} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-glass-line text-danger"><LogOut size={16} aria-hidden /> ออกจากบ้านนี้</button>
      </div>
    </Sheet>
  );
}
