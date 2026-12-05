import { pmBand } from "../lib/logic.js";

export interface BandStyle { key: string; n: 1 | 2 | 3 | 4 | 5; label: string; word: string; hint: string; color: string; bg: string; glow: string }
/** Not one of the band colours, so the fan gauge and chart never read as the air status. */
export const ACCENT = "#8fb4ff";
export const GLOW_ALPHA = 0.18;
const rgba = (hex: string, a: number) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ")} / ${a})`;
const S: Record<string, Omit<BandStyle, "key" | "label" | "glow">> = {
  very_good: { n: 1, word: "อากาศดีมาก", hint: "", color: "#5fd4a0", bg: "linear-gradient(170deg,#1c5d63,#173a52 55%,#13222f)" },
  good: { n: 2, word: "อากาศดี", hint: "", color: "#9bd96b", bg: "linear-gradient(170deg,#2d5f45,#1d4247 55%,#13222f)" },
  moderate: { n: 3, word: "อากาศปานกลาง", hint: "คนแพ้ง่ายควรอยู่ในห้องที่ปิด", color: "#e8d36a", bg: "linear-gradient(170deg,#5d5427,#3a3a2e 55%,#17202a)" },
  unhealthy_sensitive: { n: 4, word: "เริ่มมีผลต่อสุขภาพ", hint: "ปิดหน้าต่าง ใส่หน้ากากเมื่อออกนอกบ้าน", color: "#f0a04b", bg: "linear-gradient(170deg,#6c4524,#43322d 55%,#1a1c24)" },
  unhealthy: { n: 5, word: "อากาศไม่ดี", hint: "ปิดหน้าต่าง อยู่ในห้องที่เปิดเครื่อง", color: "#ef6a5b", bg: "linear-gradient(170deg,#6e2d2b,#442a31 55%,#1b1a23)" },
};
const UNKNOWN: BandStyle = { key: "unknown", n: 1, label: "ไม่มีข้อมูล", word: "ยังไม่มีข้อมูล", hint: "รอสัญญาณจากเครื่อง", color: "#9aa8b5", bg: "linear-gradient(170deg,#2a3440,#1a222b 60%,#12171d)", glow: rgba("#9aa8b5", GLOW_ALPHA) };

export function hintFor(b: BandStyle, indoor: number | null, outdoor: number | null): string {
  const known = indoor != null && outdoor != null;
  if (b.n <= 2) return known && outdoor! > indoor! + 5 ? "ปิดหน้าต่างไว้ ข้างนอกฝุ่นมากกว่า" : known && outdoor! < indoor! ? "เปิดหน้าต่างได้ ข้างนอกฝุ่นน้อยกว่า" : "";
  if (b.n === 3) return "คนแพ้ง่ายอยู่ในห้องที่เปิดเครื่องไว้";
  return b.hint;
}

export function bandStyle(pm: number | null): BandStyle {
  const b = pmBand(pm) as { key: string; label: string };
  const s = S[b.key];
  return s ? { key: b.key, label: b.label, ...s, glow: rgba(s.color, GLOW_ALPHA) } : UNKNOWN;
}
export const OFFLINE_BG = "linear-gradient(170deg,#2b2f35,#1a1d22 60%,#111317)";
export const personColor = (hue: number) => `oklch(0.74 0.12 ${hue})`;
