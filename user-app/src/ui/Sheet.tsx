import { createContext, useContext, useEffect, useId, useRef } from "react";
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

  return (
    <Dialog.Root open modal={modal} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal container={el ?? undefined}>
        <Dialog.Content aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} className="absolute inset-0 z-20 flex flex-col bg-[#101a24] outline-none">
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
