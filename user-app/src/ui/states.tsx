import { useEffect, useRef, type ReactNode } from "react";
import { CircleAlert, LoaderCircle, WifiOff } from "lucide-react";
import { useDelayed, useSlow } from "../lib/loading";

const ghost = "min-h-11 rounded-full border border-glass-line px-6 text-[15px] disabled:opacity-60";

/** One part of a screen could not load; the rest keeps working. */
export function SectionError({ text, onRetry, busy = false, className = "" }: { text: string; onRetry: () => void; busy?: boolean; className?: string }) {
  return (
    <div role="alert" className={"mx-auto grid w-full max-w-[420px] justify-items-center gap-3 rounded-2xl border border-glass-line px-4 py-6 text-center " + className}>
      <CircleAlert size={32} strokeWidth={2.5} aria-hidden className="text-band-5" />
      <p className="text-[16px] text-ink">{text}</p>
      <button type="button" onClick={onRetry} disabled={busy} className={ghost}>ลองใหม่</button>
    </div>
  );
}

/** An action failed. Sits in the flow above the controls, so it never covers the primary button. */
export function ActionToast({ text, onRetry, onHide, hideAfterMs, className = "" }: { text: string; onRetry: () => void; onHide?: () => void; hideAfterMs?: number; className?: string }) {
  const hide = useRef(onHide);
  hide.current = onHide;
  useEffect(() => {
    if (!hideAfterMs) return;
    const t = setTimeout(() => hide.current?.(), hideAfterMs);
    return () => clearTimeout(t);
  }, [hideAfterMs, text]);
  return (
    <div role="alert" className={"mb-2 flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-[#243342] py-2 pl-4 pr-2 shadow-lg " + className}>
      <span className="flex min-w-0 items-center gap-2 text-[15px] text-ink"><CircleAlert size={18} aria-hidden className="shrink-0 text-band-5" />{text}</span>
      <button type="button" onClick={onRetry} className="min-h-11 shrink-0 rounded-full bg-white px-5 text-[15px] font-semibold text-[#12222e]">ลองใหม่</button>
    </div>
  );
}

/** Slim and persistent while the connection is down; the app stays usable behind it. */
export function OfflineBanner({ show, text = "ไม่มีอินเทอร์เน็ต กำลังแสดงค่าล่าสุด" }: { show: boolean; text?: string }) {
  if (!show) return null;
  return (
    <div role="status" className="offline-banner fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-2 bg-[#3a3320] px-4 pb-2 pt-[max(8px,env(safe-area-inset-top))] text-center text-[14px] leading-6 text-[#f0dd9a]">
      <WifiOff size={16} aria-hidden className="shrink-0" />{text}
    </div>
  );
}

function Spin() { return <LoaderCircle size={20} aria-hidden className="spin shrink-0" />; }

/**
 * Waiting, failed or ready for one block of data.
 * No data yet: nothing for 300 ms, then a spinner with text; at 4 s a longer-than-usual note; at 10 s retry/cancel.
 * Data already on screen: it stays, with a quiet note while refreshing or when the refresh failed.
 */
export function LoadState({ loading, failed, hasData, label, errorText, onRetry, onCancel, age, className = "", children }: {
  loading: boolean; failed: boolean; hasData: boolean; label: string; errorText: string;
  onRetry: () => void; onCancel?: () => void; age?: string; className?: string; children?: ReactNode;
}) {
  const waiting = loading && !hasData && !failed;
  const shown = useDelayed(waiting || (loading && hasData));
  const wait = useSlow(waiting);
  if (hasData) {
    return (
      <>
        {children}
        {shown && loading && !failed && <p role="status" className="mt-2 flex items-center justify-center gap-2 text-[13px] text-ink-dim"><Spin />กำลังอัปเดต</p>}
        {failed && !loading && (
          <p role="status" className="mt-2 flex flex-wrap items-center justify-center gap-x-3 text-[13px] text-ink-dim">
            อัปเดตไม่ได้{age ? ` ข้อมูลจาก${age}` : ""}
            <button type="button" onClick={onRetry} className="min-h-11 px-2 text-[14px] text-ink underline">ลองใหม่</button>
          </p>
        )}
      </>
    );
  }
  if (failed) return <SectionError text={errorText} onRetry={onRetry} className={className} />;
  if (!loading) return <>{children}</>;
  return (
    <div role="status" aria-busy="true" className={"grid place-items-center text-center text-ink-dim " + className}>
      {shown && (
        <div className="grid justify-items-center gap-2 px-4">
          <Spin />
          <p className="text-[15px]">{label}</p>
          {wait !== "fast" && <p className="text-[14px]">กำลังใช้เวลานานกว่าปกติ</p>}
          {wait === "long" && (
            <div className="mt-1 flex gap-2">
              <button type="button" onClick={onRetry} className={ghost}>ลองใหม่</button>
              {onCancel && <button type="button" onClick={onCancel} className={ghost}>ยกเลิก</button>}
            </div>
          )}
          {wait === "long" && <p className="text-[13px]">ตรวจอินเทอร์เน็ตของคุณ แล้วกดลองใหม่</p>}
        </div>
      )}
    </div>
  );
}
