import { createContext, useContext, useEffect, useId, useRef } from "react";
import { isSwipeDown } from "../lib/swipe";
import * as Dialog from "@radix-ui/react-dialog";

export const SheetHost = createContext<{ el: HTMLElement | null; modal: boolean; inline: boolean; focusOnOpen: boolean }>({
  el: null, modal: true, inline: false, focusOnOpen: false,
});

export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const { el, modal, inline, focusOnOpen } = useContext(SheetHost);
  const id = useId();
  const pane = useRef<HTMLElement>(null);
  useEffect(() => {
    if (inline && focusOnOpen) pane.current?.focus();
  }, [inline, focusOnOpen]);

  if (inline) {
    return (
      <section ref={pane} tabIndex={-1} aria-labelledby={id} className="workspace-panel flex min-h-0 min-w-0 flex-col bg-[#101a24]">
        <span id={id} className="sr-only">{label}</span>
        {children}
      </section>
    );
  }

  const content = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (startY.current === null || !content.current) return;
    content.current.style.transform = `translateY(${Math.max(0, e.clientY - startY.current)}px)`;
  };
  const drop = (e: React.PointerEvent<HTMLDivElement>) => {
    const from = startY.current; startY.current = null;
    if (from === null || !content.current) return;
    if (isSwipeDown(from, e.clientY)) return onClose();
    content.current.style.transition = "transform .18s ease-out"; content.current.style.transform = "";
    window.setTimeout(() => { if (content.current) content.current.style.transition = ""; }, 200);
  };

  return (
    <Dialog.Root open modal={modal} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal container={el ?? undefined}>
        <Dialog.Content ref={content} aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} className="sheet-up absolute inset-0 z-20 flex flex-col bg-[#101a24] outline-none">
          <div aria-hidden onPointerDown={(e) => { startY.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} className="absolute inset-x-0 top-0 z-30 mx-auto h-8 w-32 touch-none"><span className="mx-auto mt-2 block h-1 w-10 rounded-full bg-white/30" /></div>
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
