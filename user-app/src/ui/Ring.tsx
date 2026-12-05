import type { CSSProperties } from "react";
import { motion } from "framer-motion";

export function Ring({ value, color, size = 236, dim = false }: { value: number | null; color: string; size?: number; dim?: boolean }) {
  const r = size / 2 - 12, c = 2 * Math.PI * r;
  const f = value == null ? 0 : Math.min(1, Math.max(0.04, value / 100));
  return (
    <div style={{ "--ring-size": `${size}px` } as CSSProperties} className="pm-ring relative mx-auto" role="img" aria-label={value == null ? "ไม่มีค่าฝุ่น" : `ฝุ่น PM2.5 ${Math.round(value)} ไมโครกรัมต่อลูกบาศก์เมตร`}>
      <svg viewBox={`0 0 ${size} ${size}`} className="size-full -rotate-90 overflow-visible" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(255 255 255 / .14)" strokeWidth="10" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={dim ? "#7a8794" : color} strokeWidth="10" strokeLinecap="round"
          strokeDasharray={c} animate={{ strokeDashoffset: c * (1 - f) }} transition={{ duration: 0.8, ease: [0.2, 0.7, 0.2, 1] }}
          style={{ filter: dim ? "none" : `drop-shadow(0 0 14px ${color}88)` }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="pm-value font-light leading-none tabular-nums">{value == null ? "–" : Math.round(value)}</div>
          <div className="mt-1 text-[13px] text-ink-dim">PM2.5 µg/m³</div>
        </div>
      </div>
    </div>
  );
}
