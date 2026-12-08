import { useContext, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Card } from "../ui/kit";
import { SheetHost } from "../ui/Sheet";

const button = "min-h-11 rounded-full border border-glass-line px-4 text-[15px] disabled:opacity-60";

export function ResetFault({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
  const { inline } = useContext(SheetHost);
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <p className="text-[16px] font-semibold text-danger">ที่ชาร์จหยุดเพราะผิดปกติ</p>
      <p className="text-[14px] text-ink-dim">ตรวจที่ชาร์จก่อน แล้วค่อยรีเซ็ต</p>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><button disabled={busy} className={button + " mt-3 w-full"}>{busy ? "กำลังส่งคำสั่ง…" : "รีเซ็ตที่ชาร์จ"}</button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-30 bg-black/60" />
          <Dialog.Content
            onEscapeKeyDown={(e) => { e.preventDefault(); setOpen(false); }}
            className={"workspace-dialog fixed left-1/2 z-40 max-h-[90dvh] w-full max-w-md -translate-x-1/2 space-y-4 overflow-y-auto border border-glass-line bg-[#182935] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] "
              + (inline ? "top-1/2 -translate-y-1/2 rounded-2xl" : "bottom-0 rounded-t-2xl")}>
            <Dialog.Title className="text-[18px] font-semibold">รีเซ็ตที่ชาร์จ?</Dialog.Title>
            <Dialog.Description className="text-[15px] text-ink-dim">ยืนยันว่าตรวจครบแล้ว</Dialog.Description>
            <ul className="list-disc space-y-1 pl-5 text-[15px]">
              <li>สายและที่ชาร์จไม่ร้อน</li>
              <li>ไม่มีกลิ่นไหม้</li>
              <li>แก้ต้นเหตุแล้ว</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              <Dialog.Close asChild><button className={button + " flex-1"}>ยกเลิก</button></Dialog.Close>
              <button onClick={() => { setOpen(false); onConfirm(); }} className={button + " flex-1 bg-white font-semibold text-[#12222e]"}>ตรวจแล้ว รีเซ็ต</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Card>
  );
}
