import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createSettler, createSheetDrag, snapsOpen } from "../lib/swipe";
import * as Dialog from "@radix-ui/react-dialog";

export const SheetHost = createContext<{ el: HTMLElement | null; modal: boolean; inline: boolean; focusOnOpen: boolean; desktop?: boolean; drag?: ReturnType<typeof createSheetDrag> }>({
  el: null, modal: true, inline: false, focusOnOpen: false,
});

const OWN_GESTURE = "input, select, textarea, [role=slider], [data-no-pull]";
const SLOP = 8;

function canPull(target: Element, sheet: Element) {
  if (target.closest(OWN_GESTURE)) return false;
  for (let el: Element | null = target; el && el !== sheet; el = el.parentElement) if (el.scrollTop > 0) return false;
  return true;
}

export function Sheet({ label, onClose, children, swipeToOpen }: { label: string; onClose: () => void; children: React.ReactNode; swipeToOpen?: boolean }) {
  const { el, modal, inline, focusOnOpen, desktop, drag } = useContext(SheetHost);
  const id = useId();
  const pane = useRef<HTMLElement>(null);
  useEffect(() => {
    if (inline && focusOnOpen) pane.current?.focus();
  }, [inline, focusOnOpen]);

  const [settler] = useState(createSettler);
  const grab = useRef<{ id: number; x: number; y: number; time: number; moved: boolean } | null>(null);
  // non-passive: cancelling the touch move is the only way to stop the browser from taking a downward pull as a scroll
  const holdTouch = useCallback((e: TouchEvent) => {
    const start = grab.current, touch = e.touches[0];
    if (!start || !touch || !e.cancelable) return;
    const dy = touch.clientY - start.y;
    if (start.moved || (dy > 0 && dy > Math.abs(touch.clientX - start.x))) e.preventDefault();
  }, []);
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
    el.addEventListener("touchmove", holdTouch, { passive: false });
    openingDrag?.attach((offset, result) => {
      el.classList.remove("sheet-up");
      el.style.transition = "none";
      el.style.transform = `translateY(${Math.max(0, el.offsetHeight - offset)}px)`;
      if (result) settler.settle(el, snapsOpen(result.distance, el.offsetHeight, result.velocity), close);
    });
  }, [openingDrag, settler, close, holdTouch]);

  if (inline) {
    return (
      <section ref={pane} tabIndex={-1} aria-labelledby={id} className="workspace-panel flex min-h-0 min-w-0 flex-col bg-[#101a24]">
        <span id={id} className="sr-only">{label}</span>
        {children}
      </section>
    );
  }

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const sheet = e.currentTarget, target = e.target as Element;
    // events from dialogs portalled out of the sheet still bubble here through React
    if (desktop || !e.isPrimary || e.button !== 0 || !sheet.contains(target)) return;
    const allowed = e.pointerType === "touch" ? canPull(target, sheet) : e.clientY - sheet.getBoundingClientRect().top < 96;
    grab.current = allowed ? { id: e.pointerId, x: e.clientX, y: e.clientY, time: performance.now(), moved: false } : null;
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = grab.current;
    if (!start || start.id !== e.pointerId) return;
    const down = e.clientY - start.y;
    const dy = Math.max(0, down);
    if (!start.moved) {
      const across = Math.abs(e.clientX - start.x);
      if (Math.max(Math.abs(down), across) < SLOP) return;
      if (down <= across) {
        grab.current = null;
        return;
      }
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
        <Dialog.Content ref={attach} onPointerDown={onDown} onPointerMove={onMove} onPointerLeave={(e) => { if (!grab.current?.moved) onEnd(e); }} onPointerUp={onEnd} onPointerCancel={onEnd} onLostPointerCapture={(e) => { if (e.target === e.currentTarget) onEnd(e); }} aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} className="absolute inset-0 z-20 flex flex-col bg-[#101a24] outline-none mobile-sheet sheet-up">
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-2 z-30 mx-auto block h-1 w-10 rounded-full bg-white/30" />
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
