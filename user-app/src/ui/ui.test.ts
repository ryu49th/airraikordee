import { describe, expect, it } from "vitest";
import { initial, labelFor, timeAgo } from "./kit";
import { bandStyle, hintFor } from "./theme";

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
  it("compares the Bangkok estimate with the indoor reading without advising on windows", () => {
    expect(hintFor(good, 10, 40, true)).toBe("ค่าประมาณฝุ่นในกรุงเทพฯ สูงกว่าค่าในห้อง");
    expect(hintFor(good, 10, 5, true)).toBe("ค่าประมาณฝุ่นในกรุงเทพฯ ต่ำกว่าค่าในห้อง");
    expect(hintFor(good, 10, null, true)).toBe("");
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
