import { describe, expect, it } from "vitest";
import { initial } from "./kit";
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
    expect(hintFor(good, 10, null)).not.toContain("หน้าต่าง");
  });
});
