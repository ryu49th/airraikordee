import { createContext, useContext } from "react";
import * as Dialog from "@radix-ui/react-dialog";

export const SheetHost = createContext<{ el: HTMLElement | null; modal: boolean }>({ el: null, modal: true });

export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const { el, modal } = useContext(SheetHost);
  return (
    <Dialog.Root open modal={modal} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal container={el ?? undefined}>
        <Dialog.Content aria-describedby={undefined} onInteractOutside={(e) => e.preventDefault()} className="absolute inset-0 z-20 flex flex-col bg-[#101a24] outline-none">
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
