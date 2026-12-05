import clsx from "clsx";
import { useState } from "react";
import type { Person } from "../lib/backend";
import { personColor } from "./theme";

export function initial(name: string) {
  const t = name.trim().replace(/^[เแโใไ]+/, "");
  const m = t.match(/^ห([งญนมยรลว])/);
  if (m) return m[1];
  const c = t.match(/[ก-ฮA-Za-z0-9]/);
  return (c ? c[0] : name.trim().slice(0, 1)).toUpperCase();
}

function chars(name: string) {
  const c = Array.from(name.trim());
  const i = /^[เแโใไ]/.test(c[0] ?? "") ? 1 : 0;
  if (c[i] === "ห" && c[i + 1] && "งญนมยรลว".includes(c[i + 1])) c.splice(i, 1);
  return c;
}
export function labelFor(p: Person, all: Person[]) {
  const a = initial(p.name);
  const others = all.filter((o) => o.id !== p.id);
  if (!others.some((o) => initial(o.name) === a)) return a;
  const mine = chars(p.name);
  for (let k = 2; k <= 4; k++) {
    const mk = mine.slice(0, k).join("");
    if (!others.some((o) => chars(o.name).slice(0, k).join("") === mk)) return mk.toUpperCase();
  }
  return mine.slice(0, 2).join("").toUpperCase();
}

export function Avatar({ p, size = 28, ring, all }: { p: Person; size?: number; ring?: boolean; all?: Person[] }) {
  const [broken, setBroken] = useState<string | null>(null);
  const photo = p.photo && broken !== p.photo ? p.photo : null;
  return (
    <span className={clsx("inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold text-[#10202c]", ring && "ring-2 ring-[#13222f]")}
      style={{ width: size, height: size, background: personColor(p.color), fontSize: Math.max(11, size * (all && labelFor(p, all).length > 1 ? 0.38 : 0.46)) }} aria-hidden>
      {photo ? <img src={photo} alt="" width={size} height={size} referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(photo)} className="size-full object-cover" /> : all ? labelFor(p, all) : initial(p.name)}
    </span>
  );
}

export function Seg<T extends string>({ value, onChange, options, label, disabled, pills = false }: { value: T | null; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string; disabled?: boolean; pills?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={pills ? "metric-options flex gap-2 overflow-x-auto" : "flex rounded-full bg-black/25 p-1"}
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
          className={clsx("min-h-11 rounded-full text-[15px] transition-colors",
            pills ? "shrink-0 border px-4" : "flex-1 px-2",
            value === o.id ? "border-white bg-white font-semibold text-[#12222e]" : "border-glass-line text-ink-dim",
            disabled && "opacity-50")}>{o.label}</button>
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
  if (s < 600) return `${Math.floor(s / 60)} นาที ${s % 60} วินาทีที่แล้ว`;
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  if (s < 86400) return `${Math.floor(s / 3600)} ชั่วโมงที่แล้ว`;
  return `${Math.floor(s / 86400)} วันที่แล้ว`;
}
