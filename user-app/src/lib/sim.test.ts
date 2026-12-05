import { describe, expect, it } from "vitest";
import { DEMO_CODE, World } from "./world";
import { duration, onOff, simChips, simState, toggleCooking, toggleOnline } from "./sim";

function worldWithHouse(now: { t: number }) {
  const w = new World({ now: () => now.t });
  w.createHouse("p-mai", DEMO_CODE, "ห้องนั่งเล่น");
  return w;
}

describe("simulate switches show their state", () => {
  it("cooking: off -> on -> off changes the label and the chip", () => {
    const w = worldWithHouse({ t: 1_800_000_000 });
    expect(simState(w).cooking).toBe(false);
    expect(onOff(simState(w).cooking)).toBe("ปิด");
    expect(simChips(simState(w))).toEqual([]);
    toggleCooking(w);
    expect(onOff(simState(w).cooking)).toBe("เปิดอยู่");
    expect(simChips(simState(w))).toEqual(["จำลอง: ทำอาหาร อยู่"]);
    toggleCooking(w);
    expect(simState(w).cooking).toBe(false);
    expect(simChips(simState(w))).toEqual([]);
  });
  it("device: online -> offline shows how long, back online clears it", () => {
    const now = { t: 1_800_000_000 };
    const w = worldWithHouse(now);
    expect(simState(w)).toMatchObject({ online: true, offlineFor: null });
    toggleOnline(w);
    now.t += 75;
    expect(simState(w)).toMatchObject({ online: false, offlineFor: 75 });
    expect(simChips(simState(w))).toEqual(["จำลอง: เครื่องหลุด อยู่ 1 นาที 15 วินาที"]);
    toggleOnline(w);
    expect(simState(w)).toMatchObject({ online: true, offlineFor: null });
    expect(simChips(simState(w))).toEqual([]);
  });
  it("duration text", () => { expect(duration(5)).toBe("5 วินาที"); expect(duration(125)).toBe("2 นาที 5 วินาที"); });
});
