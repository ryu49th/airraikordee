import { useEffect, useRef } from "react";
import { CircleAlert } from "lucide-react";

/** Field error: sits under the field, the input and its value stay. Link it with aria-describedby={id}. */
export function ErrorNote({ text, id, className = "" }: { text: string; id?: string; className?: string }) {
  const el = useRef<HTMLParagraphElement>(null);
  useEffect(() => { el.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [text]);
  return (
    <p ref={el} id={id} role="alert" className={"scroll-my-4 flex items-start gap-2 text-[14px] leading-6 text-ink " + className}>
      <CircleAlert size={16} aria-hidden className="mt-1 shrink-0 text-band-5" /><span>{text}</span>
    </p>
  );
}

/** props for an input whose error text is rendered with the same id */
export const invalidProps = (id: string, on: boolean) => on ? { "aria-invalid": true as const, "aria-describedby": id } : {};
