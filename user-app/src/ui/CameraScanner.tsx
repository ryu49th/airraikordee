import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { startCameraScan } from "../lib/cameraScan";

export function CameraScanner({ onFinish }: { onFinish: (value?: string) => void }) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const opener = useRef(document.activeElement);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!video) return;
    const stop = startCameraScan(video, onFinish, setError);
    const hide = () => { stop(); onFinish(); };
    window.addEventListener("pagehide", hide);
    return () => { stop(); window.removeEventListener("pagehide", hide); };
  }, [video, onFinish]);

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onFinish(); }}>
      <Dialog.Portal>
        <Dialog.Content
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener.current instanceof HTMLElement) opener.current.focus();
          }}
          className="fixed inset-0 z-50 flex flex-col bg-[#101a24] px-5 pt-[max(16px,env(safe-area-inset-top))] pb-[max(16px,env(safe-area-inset-bottom))] text-ink"
        >
          <div className="mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Dialog.Title className="text-[20px] font-semibold">สแกน QR บนตัวเครื่อง</Dialog.Title>
              <Dialog.Close className="min-h-11 rounded-full border border-glass-line px-4 text-[15px]">
                {error ? "กลับไปพิมพ์รหัส" : "ยกเลิก"}
              </Dialog.Close>
            </div>
            <Dialog.Description className="text-[16px] text-ink-dim" role={error ? "alert" : undefined}>
              {error ?? "เล็งกล้องไปที่ QR ใต้เครื่องหรือบนกล่อง"}
            </Dialog.Description>
            <div hidden={!!error} className="relative min-h-0 flex-1 overflow-hidden rounded-3xl bg-black">
              <video ref={setVideo} muted playsInline aria-hidden className="h-full w-full object-contain" />
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
