import { useContext, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BackendError, type House, type LeaveChoice } from "../lib/backend";
import { SheetHost } from "../ui/Sheet";
import { detachChoice } from "../lib/detachDevice";
import { ErrorNote } from "../ui/ErrorNote";

export type Detach = (choice: LeaveChoice) => Promise<void>;

const button = "min-h-11 rounded-full border border-glass-line px-4 disabled:opacity-60";
const field = "min-h-11 w-full rounded-xl border border-glass-line bg-[#182935] px-3 text-[16px]";
const labels = {
  leave: "ถอดเครื่อง",
  transfer: "ย้ายความเป็นเจ้าของ",
  deleteForAll: "ลบบ้านสำหรับทุกคน",
};

export function DetachDevice({ house, uid, onDetach, label }: { house: House; uid: string; onDetach: Detach; label: string }) {
  const { inline } = useContext(SheetHost);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<LeaveChoice["action"]>("leave");
  const [nextOwner, setNextOwner] = useState("");
  const [room, setRoom] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const owner = house.members.find((m) => m.personId === uid)?.role === "owner";
  const members = house.members.filter((m) => m.role === "member");
  const shared = owner && house.members.length > 1;
  const selected = shared ? action : "leave";
  const choice = detachChoice(house, uid, selected, nextOwner, room);

  const changeOpen = (value: boolean) => {
    if (pending.current) return;
    if (value) {
      setAction("leave");
      setNextOwner("");
      setRoom("");
      setError("");
    }
    setOpen(value);
  };

  const confirm = async () => {
    if (pending.current || !choice) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await onDetach(choice);
    } catch (e) {
      setError(e instanceof BackendError ? e.message : "ถอดเครื่องไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild><button className={button + " w-full text-danger"}>{label}</button></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/60" />
        <Dialog.Content
          onEscapeKeyDown={(e) => { e.preventDefault(); changeOpen(false); }}
          className={"workspace-dialog fixed left-1/2 z-40 max-h-[90dvh] w-full max-w-md -translate-x-1/2 space-y-4 overflow-y-auto border border-glass-line bg-[#182935] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] "
            + (inline ? "top-1/2 -translate-y-1/2 rounded-2xl" : "bottom-0 rounded-t-2xl")}>
          <Dialog.Title className="text-[18px] font-semibold">ถอดพัดลมฟอกอากาศนี้ออกจากบัญชี</Dialog.Title>
          <Dialog.Description className="text-[15px] text-ink-dim">คุณจะออกจากบ้านนี้ ดูประวัติและรับแจ้งเตือนของเครื่องนี้ไม่ได้</Dialog.Description>
          {shared && (
            <div className="space-y-3">
              <p className="text-[15px]">บ้านนี้ยังมีสมาชิก เลือกวิธีถอดเครื่อง</p>
              <div className="grid gap-2">
                <button disabled={busy} aria-pressed={action === "transfer"} onClick={() => setAction("transfer")} className={button + " aria-pressed:bg-white aria-pressed:text-[#12222e]"}>{labels.transfer}</button>
                <button disabled={busy} aria-pressed={action === "deleteForAll"} onClick={() => setAction("deleteForAll")} className={button + " aria-pressed:bg-white aria-pressed:text-[#12222e]"}>{labels.deleteForAll}</button>
              </div>
              {action === "transfer" && <label className="block space-y-1">
                <span>เลือกเจ้าของคนใหม่</span>
                <select className={field} value={nextOwner} disabled={busy} onChange={(e) => setNextOwner(e.target.value)}>
                  <option value="">เลือกสมาชิก</option>
                  {members.map((m) => <option key={m.personId} value={m.personId}>{house.people[m.personId]?.name ?? m.personId}</option>)}
                </select>
              </label>}
              {action === "deleteForAll" && <label className="block space-y-1">
                <span className="block text-ink-dim">ทุกคนจะออกจากบ้านนี้และเสียสิทธิ์ดูประวัติและรับแจ้งเตือน</span>
                <span>พิมพ์ชื่อห้อง “{house.device.room}” เพื่อยืนยัน</span>
                <input className={field} autoComplete="off" value={room} disabled={busy} onChange={(e) => setRoom(e.target.value)} />
              </label>}
            </div>
          )}
          {error && <ErrorNote id="detach-error" text={error} />}
          <div className="flex flex-wrap gap-2">
            <Dialog.Close asChild><button disabled={busy} className={button + " flex-1"}>ยกเลิก</button></Dialog.Close>
            <button disabled={busy || !choice} onClick={confirm} className={button + " flex-1 border-danger text-danger"}>{busy ? "กำลังถอดเครื่อง…" : shared && selected !== "leave" ? `ยืนยัน${labels[selected]}` : labels.leave}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
