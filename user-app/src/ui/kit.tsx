import clsx from "clsx";
import type { Person } from "../lib/backend";
import { personColor } from "./theme";

export function initial(name: string) {
  const t = name.trim().replace(/^[เแโใไ]+/, "");
  const m = t.match(/^ห([งญนมยรลว])/);
  if (m) return m[1];
  const c = t.match(/[ก-ฮA-Za-z0-9]/);
  return (c ? c[0] : name.trim().slice(0, 1)).toUpperCase();
}

/** One letter, or more when people in the house would share it: first letter + second, then first + last (colour alone must not tell them apart). */
export function labelFor(p: Person, all: Person[]) {
  const a = initial(p.name);
  const others = all.filter((o) => o.id !== p.id);
  if (!others.some((o) => initial(o.name) === a)) return a;
  const letters = (n: string) => Array.from(n.trim().replace(/^[เแโใไ]+/, "").replace(/[^ก-ฮA-Za-z0-9]/g, ""));
  const mine = letters(p.name);
  const two = (l: string[]) => (l[0] ?? "") + (l[1] ?? "");
  const cand = [two(mine), (mine[0] ?? "") + (mine[mine.length - 1] ?? ""), Array.from(p.name.trim()).slice(0, 2).join("")];
  const taken = (c: string) => others.some((o) => labelFor0(o) === c);
  return (cand.find((c) => c.length > 1 && !taken(c)) ?? cand[0]).toUpperCase();
}
const labelFor0 = (o: Person) => initial(o.name);

export function Avatar({ p, size = 28, ring, all }: { p: Person; size?: number; ring?: boolean; all?: Person[] }) {
  return (
    <span className={clsx("inline-grid shrink-0 place-items-center rounded-full font-semibold text-[#10202c]", ring && "ring-2 ring-[#13222f]")}
      style={{ width: size, height: size, background: personColor(p.color), fontSize: Math.max(11, size * (all && labelFor(p, all).length > 1 ? 0.38 : 0.46)) }} aria-hidden>{all ? labelFor(p, all) : initial(p.name)}</span>
  );
}

export function Seg<T extends string>({ value, onChange, options, label, disabled }: { value: T | null; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-full bg-black/25 p-1"
      onKeyDown={(e) => {
        const i = Math.max(0, options.findIndex((o) => o.id === value));
        const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const n = options[(i + d + options.length) % options.length];
        onChange(n.id);
        (e.currentTarget.querySelector(`[data-id="${n.id}"]`) as HTMLElement | null)?.focus();
      }}>
      {options.map((o) => (
        <button key={o.id} data-id={o.id} role="radio" aria-checked={value === o.id} tabIndex={value === o.id || (value === null && o.id === options[0].id) ? 0 : -1} disabled={disabled} onClick={() => onChange(o.id)}
          className={clsx("min-h-11 flex-1 rounded-full px-2 text-[15px] transition-colors", value === o.id ? "bg-white font-semibold text-[#12222e]" : "text-ink-dim", disabled && "opacity-50")}>{o.label}</button>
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
  if (!ts || ts <= 0) return "ยังไม่มีข้อมูล";
  const s = Math.max(0, now - ts);
  if (s < 10) return "เมื่อสักครู่";
  if (s < 60) return `${s} วินาทีที่แล้ว`;
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  if (s < 86400) return `${Math.floor(s / 3600)} ชั่วโมงที่แล้ว`;
  return `${Math.floor(s / 86400)} วันที่แล้ว`;
}
