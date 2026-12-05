import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createSettler, createSheetDrag, snapsOpen } from "../lib/swipe";
import * as Dialog from "@radix-ui/react-dialog";

export const SheetHost = createContext<{ el: HTMLElement | null; modal: boolean; inline: boolean; focusOnOpen: boolean; drag?: ReturnType<typeof createSheetDrag> }>({
  el: null, modal: true, inline: false, focusOnOpen: false,
});

export function Sheet({ label, onClose, children, swipeToOpen }: { label: string; onClose: () => void; children: React.ReactNode; swipeToOpen?: boolean }) {
  const { el, modal, inline, focusOnOpen, drag } = useContext(SheetHost);
  const id = useId();
  const pane = useRef<HTMLElement>(null);
  useEffect(() => {
    if (inline && focusOnOpen) pane.current?.focus();
  }, [inline, focusOnOpen]);

  const [settler] = useState(createSettler);
  const grab = useRef<{ id: number; y: number; time: number; moved: boolean } | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  const close = useCallback(() => {
    settler.cancel();
    closeRef.current();
  }, [settler]);
  const openingDrag = !inline && swipeToOpen ? drag : undefined;
  const attach = useCallback((el: HTMLDivElement | null) => {
    if (!el) {
      grab.current = null;
      settler.cancel();
      openingDrag?.attach(null);
      return;
    }
    openingDrag?.attach((offset, result) => {
      el.classList.remove("sheet-up");
      el.style.transition = "none";
      el.style.transform = `translateY(${Math.max(0, el.offsetHeight - offset)}px)`;
      if (result) settler.settle(el, snapsOpen(result.distance, el.offsetHeight, result.velocity), close);
    });
  }, [openingDrag, settler, close]);

  if (inline) {
    return (
      <section ref={pane} tabIndex={-1} aria-labelledby={id} className="workspace-panel flex min-h-0 min-w-0 flex-col bg-[#101a24]">
        <span id={id} className="sr-only">{label}</span>
        {children}
      </section>
    );
  }

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (grab.current || e.button !== 0 || e.clientY - e.currentTarget.getBoundingClientRect().top >= 96) return;
    grab.current = { id: e.pointerId, y: e.clientY, time: performance.now(), moved: false };
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = grab.current;
    if (!start || start.id !== e.pointerId) return;
    const dy = Math.max(0, e.clientY - start.y);
    if (!start.moved) {
      if (dy < 4) return;
      start.moved = true;
      settler.cancel();
      e.currentTarget.classList.remove("sheet-up");
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    e.currentTarget.style.transition = "none";
    e.currentTarget.style.transform = `translateY(${dy}px)`;
  };
  const onEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = grab.current;
    if (!start || start.id !== e.pointerId) return;
    grab.current = null;
    if (!start.moved) return;
    const dy = Math.max(0, e.clientY - start.y);
    const velocity = dy / Math.max(1, performance.now() - start.time);
    settler.settle(e.currentTarget, e.type !== "pointerup" || !snapsOpen(dy, e.currentTarget.offsetHeight, velocity), close);
  };

  return (
    <Dialog.Root open modal={modal} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal container={el ?? undefined}>
        <Dialog.Content ref={attach} onPointerDown={onDown} onPointerMove={onMove} onPointerLeave={(e) => { if (!grab.current?.moved) onEnd(e); }} onPointerUp={onEnd} onPointerCancel={onEnd} onLostPointerCapture={onEnd} aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} className="absolute inset-0 z-20 flex flex-col bg-[#101a24] outline-none mobile-sheet sheet-up">
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-2 z-30 mx-auto block h-1 w-10 rounded-full bg-white/30" />
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
