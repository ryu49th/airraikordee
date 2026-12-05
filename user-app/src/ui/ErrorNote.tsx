import { useEffect, useRef } from "react";

export function ErrorNote({ text, className = "" }: { text: string; className?: string }) {
  const el = useRef<HTMLParagraphElement>(null);
  useEffect(() => { el.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [text]);
  return <p ref={el} role="alert" className={"scroll-my-4 rounded-xl border border-danger bg-[#3a1d1d] px-3 py-2.5 text-[15px] font-semibold text-white " + className}>{text}</p>;
}
