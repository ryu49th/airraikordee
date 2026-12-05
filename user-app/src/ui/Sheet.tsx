import { createContext, useContext, useEffect, useId, useRef } from "react";
import { applyDrag, settle, sheetCtl, snapsOpen } from "../lib/swipe";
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
  const openedByDrag = useRef(sheetCtl.dragging);
  const grab = useRef<{ y: number; t: number } | null>(null);
  useEffect(() => {
    sheetCtl.el = content.current;
    sheetCtl.close = onClose;
    if (sheetCtl.dragging) applyDrag(sheetCtl.dy);
    return () => { sheetCtl.el = null; sheetCtl.close = null; };
  });
  const near = (e: React.PointerEvent<HTMLDivElement>) => !!content.current && e.clientY - content.current.getBoundingClientRect().top < 96;
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => { if (near(e)) grab.current = { y: e.clientY, t: performance.now() }; };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = grab.current; if (!g || !content.current) return;
    const dy = Math.max(0, e.clientY - g.y);
    content.current.style.transition = "none";
    content.current.style.transform = `translateY(${dy}px)`;
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = grab.current; grab.current = null;
    if (!g || !content.current) return;
    const dy = Math.max(0, e.clientY - g.y), v = dy / Math.max(1, performance.now() - g.t);
    sheetCtl.el = content.current; sheetCtl.close = onClose;
    settle(!snapsOpen(dy, content.current.offsetHeight, v));
  };

  return (
    <Dialog.Root open modal={modal} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal container={el ?? undefined}>
        <Dialog.Content ref={content} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} style={openedByDrag.current ? { transform: "translateY(100%)" } : undefined} aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} className={"absolute inset-0 z-20 flex flex-col bg-[#101a24] outline-none" + (openedByDrag.current ? "" : " sheet-up")}>
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-2 z-30 mx-auto block h-1 w-10 rounded-full bg-white/30" />
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
