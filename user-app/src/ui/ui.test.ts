import { describe, expect, it } from "vitest";
import { initial, labelFor, timeAgo } from "./kit";
import { ACCENT, GLOW_ALPHA, bandStyle, hintFor } from "./theme";

describe("initial", () => {
  it("skips leading vowels and a silent ห", () => {
    expect(initial("ใหม่")).toBe("ม");
    expect(initial("เมย์")).toBe("ม");
    expect(initial("แม่")).toBe("ม");
    expect(initial("หมู")).toBe("ม");
    expect(initial("หนู")).toBe("น");
    expect(initial("หาญ")).toBe("ห");
    expect(initial("Mai")).toBe("M");
  });
});
describe("hintFor", () => {
  const good = bandStyle(10);
  it("advises about windows only when outside is clearly better or worse", () => {
    expect(hintFor(good, 10, 40)).toContain("ปิดหน้าต่าง");
    expect(hintFor(good, 10, 5)).toContain("เปิดหน้าต่าง");
    expect(hintFor(good, 10, 13)).not.toContain("เปิดหน้าต่าง");
    expect(hintFor(good, 10, null)).toBe("");
    expect(hintFor(bandStyle(5), 5, 5)).toBe("");
    expect(hintFor(bandStyle(100), 100, null)).not.toBe("");
  });
});
describe("labelFor", () => {
  const P = (id: string, name: string) => ({ id, name, color: 0 });
  it("keeps one letter unless two people share it, then makes them differ", () => {
    const all = [P("a", "ใหม่"), P("b", "แม่"), P("c", "มด"), P("d", "มะลิ")];
    expect(labelFor(all[0], [all[0]])).toBe("ม");
    const l = all.map((p) => labelFor(p, all));
    expect(new Set(l).size).toBe(4);
    expect(l).toContain("แม");
    expect(l).not.toContain("มม");
  });
  it("lengthens shared prefixes", () => {
    const all = [P("a", "สมชาย"), P("b", "สมศรี"), P("c", "ปู่"), P("d", "ป้า")];
    const l = all.map((p) => labelFor(p, all));
    expect(new Set(l).size).toBe(4);
  });
});
describe("timeAgo", () => {
  it("ticks in seconds for ten minutes", () => {
    const at = (s: number) => timeAgo(1000, 1000 + s);
    expect(at(5)).toBe("เมื่อสักครู่");
    expect(at(59)).toBe("59 วินาทีที่แล้ว");
    expect(at(61)).toBe("1 นาที 1 วินาทีที่แล้ว");
    expect(at(599)).toBe("9 นาที 59 วินาทีที่แล้ว");
    expect(at(600)).toBe("10 นาทีที่แล้ว");
  });
});

describe("band colours on the desktop room card", () => {
  const CARD = "#151a21";
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  it.each([5, 20, 30, 60, 120, null])("keeps text and graphics readable at pm %s", (pm) => {
    const b = bandStyle(pm);
    const hero = rgb(b.color).map((v, i) => v * GLOW_ALPHA + rgb(CARD)[i] * (1 - GLOW_ALPHA)); // brightest pixel of the glow
    // the band colour is the large PM number and the ring, so the 3:1 rule for large text and graphics applies
    expect(ratio(rgb(b.color), hero)).toBeGreaterThanOrEqual(3);
    expect(ratio(rgb(ACCENT), hero)).toBeGreaterThanOrEqual(3);
    expect(ratio(rgb("#eef3f7"), hero)).toBeGreaterThanOrEqual(4.5);
  });
});
