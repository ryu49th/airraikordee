import clsx from "clsx";
import type { Person } from "../lib/backend";
import { personColor } from "./theme";

export function Avatar({ p, size = 28, ring }: { p: Person; size?: number; ring?: boolean }) {
  return (
    <span className={clsx("inline-grid shrink-0 place-items-center rounded-full font-semibold text-[#10202c]", ring && "ring-2 ring-[#13222f]")}
      style={{ width: size, height: size, background: personColor(p.color), fontSize: size * 0.46 }} aria-hidden>{p.name.slice(0, 1)}</span>
  );
}

export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-full bg-black/25 p-1">
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={clsx("min-h-11 flex-1 rounded-full px-2 text-[15px] transition-colors", value === o.id ? "bg-white font-semibold text-[#12222e]" : "text-ink-dim")}>{o.label}</button>
      ))}
    </div>
  );
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={clsx("rounded-2xl border border-glass-line bg-glass p-4 backdrop-blur-md", className)}>{children}</div>;
}

export function Row({ label, value, onClick, hint }: { label: string; value?: React.ReactNode; onClick?: () => void; hint?: string }) {
  const inner = (
    <>
      <span className="text-left"><span className="block text-[16px]">{label}</span>{hint && <span className="block text-[13px] text-ink-dim">{hint}</span>}</span>
      <span className="text-[15px] text-ink-dim">{value}</span>
    </>
  );
  const cls = "flex min-h-12 w-full items-center justify-between gap-3 border-b border-glass-line py-2 last:border-0";
  return onClick ? <button onClick={onClick} className={cls}>{inner}</button> : <div className={cls}>{inner}</div>;
}

export function timeAgo(ts: number, now: number) {
  const s = Math.max(0, now - ts);
  if (s < 10) return "เมื่อสักครู่";
  if (s < 60) return `${s} วินาทีที่แล้ว`;
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  if (s < 86400) return `${Math.floor(s / 3600)} ชั่วโมงที่แล้ว`;
  return `${Math.floor(s / 86400)} วันที่แล้ว`;
}
