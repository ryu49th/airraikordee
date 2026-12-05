import { useState } from "react";
import { ErrorNote, invalidProps } from "./ErrorNote";
import { ActionToast, LoadState, OfflineBanner, SectionError } from "./states";

const noop = () => {};

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="mb-8"><h2 className="mb-3 text-[15px] text-ink-dim">{title}</h2>{children}</section>;
}

/** every error and waiting state in one place, for review; opened with ?view=states in the demo build */
export function StatesDemo() {
  const [offline, setOffline] = useState(true);
  return (
    <main className="mx-auto max-w-[480px] px-4 py-6 pb-[max(24px,env(safe-area-inset-bottom))]">
      <OfflineBanner show={offline} />
      <h1 className="mb-6 mt-6 text-[22px] font-semibold">สถานะทั้งหมด</h1>
      <Block title="1 ข้อความใต้ช่อง">
        <input aria-label="รหัส" defaultValue="AB12-CD3" {...invalidProps("demo-err", true)} className="min-h-12 w-full rounded-xl border border-glass-line bg-black/25 px-4 text-[18px]" />
        <ErrorNote id="demo-err" text="รหัสต้องมี 8 ตัว ตรวจรหัสบนตัวเครื่องอีกครั้ง" className="mt-2" />
      </Block>
      <Block title="2 ส่วนที่โหลดไม่ได้"><SectionError text="โหลดประวัติฝุ่นไม่ได้" onRetry={noop} /></Block>
      <Block title="3 สั่งงานไม่สำเร็จ"><ActionToast text="ส่งคำสั่งไม่สำเร็จ" onRetry={noop} /><ActionToast text="เครื่องยังไม่ตอบ" onRetry={noop} /></Block>
      <Block title="4 ออฟไลน์">
        <button type="button" onClick={() => setOffline((v) => !v)} className="min-h-11 rounded-full border border-glass-line px-5 text-[15px]">{offline ? "ซ่อนแถบ" : "แสดงแถบ"}</button>
      </Block>
      <Block title="กำลังโหลด (ครั้งแรก)"><LoadState loading failed={false} hasData={false} label="กำลังโหลดประวัติ" errorText="" onRetry={noop} onCancel={noop} className="min-h-32" /></Block>
      <Block title="มีข้อมูลเดิม กำลังอัปเดต">
        <LoadState loading failed={false} hasData label="" errorText="" onRetry={noop}><p className="rounded-2xl border border-glass-line p-4">ฝุ่น 18 µg/m³</p></LoadState>
      </Block>
      <Block title="มีข้อมูลเดิม อัปเดตไม่ได้">
        <LoadState loading={false} failed hasData label="" errorText="" onRetry={noop} age="3 นาทีก่อน"><p className="rounded-2xl border border-glass-line p-4">ฝุ่น 18 µg/m³</p></LoadState>
      </Block>
    </main>
  );
}
