import { describe, expect, it } from "vitest";
import { World, mockBackend, DEMO_CODE } from "./world";
import { BackendError } from "./backend";

const mk = () => { let t = 1_800_000_000; const w = new World({ tickMs: 0, now: () => t }); return { w, adv: (s: number) => { t += s; } }; };

describe("world", () => {
  it("claims a device once and makes the caller owner", async () => {
    const { w } = mk();
    const mai = mockBackend(w, "p-mai"), mom = mockBackend(w, "p-mom");
    const h = await mai.claimDevice(DEMO_CODE.toLowerCase(), "ห้องนอน");
    expect(w.houses.get(h.id)?.members[0]).toMatchObject({ personId: "p-mai", role: "owner" });
    await expect(mom.claimDevice(DEMO_CODE, "x")).rejects.toMatchObject({ code: "code_used" });
    await expect(mom.claimDevice("NOPE-0000", "x")).rejects.toBeInstanceOf(BackendError);
  });
  it("invite expires and a joiner sees changes of the owner live", async () => {
    const { w, adv } = mk();
    const mai = mockBackend(w, "p-mai"), mom = mockBackend(w, "p-mom");
    const h = await mai.claimDevice(DEMO_CODE, "ห้องนั่งเล่น");
    const inv = await mai.createInvite(h.id);
    adv(86401);
    await expect(mom.joinHouse(inv.code)).rejects.toMatchObject({ code: "bad_code" });
    const inv2 = await mai.createInvite(h.id);
    await mom.joinHouse(inv2.code);
    let seen = "";
    mom.watchHouse(h.id, (x) => { seen = x.device.fanMode; });
    await mai.setFan(h.id, "quiet");
    expect(seen).toBe("quiet");
    expect(w.houses.get(h.id)!.activity[0].text).toContain("เงียบ");
  });
  it("only the owner can invite or remove; owner must hand over before leaving", async () => {
    const { w } = mk();
    const mai = mockBackend(w, "p-mai"), mom = mockBackend(w, "p-mom");
    const h = await mai.claimDevice(DEMO_CODE, "r");
    await mom.joinHouse((await mai.createInvite(h.id)).code);
    await expect(mom.createInvite(h.id)).rejects.toMatchObject({ code: "denied" });
    await expect(mom.removeMember(h.id, "p-mai")).rejects.toMatchObject({ code: "denied" });
    await expect(mai.leaveHouse(h.id)).rejects.toMatchObject({ code: "denied" });
    await mai.transferOwner(h.id, "p-mom");
    await mai.leaveHouse(h.id);
    expect(w.houses.get(h.id)!.members.map((m) => m.personId)).toEqual(["p-mom"]);
  });
  it("a removed member's listener gets a denied error, and the last owner leaving frees the device", async () => {
    const { w } = mk();
    const mai = mockBackend(w, "p-mai"), mom = mockBackend(w, "p-mom");
    const h = await mai.claimDevice(DEMO_CODE, "r");
    await mom.joinHouse((await mai.createInvite(h.id)).code);
    let err = "";
    mom.watchHouse(h.id, () => {}, (e) => { err = e.code; });
    await mai.removeMember(h.id, "p-mom");
    expect(err).toBe("denied");
    await mai.leaveHouse(h.id);
    expect(w.houses.size).toBe(0);
    await expect(mom.claimDevice(DEMO_CODE, "again")).resolves.toBeTruthy();
  });
  it("leaving is logged under the person who left", async () => {
    const { w } = mk();
    const mai = mockBackend(w, "p-mai"), mom = mockBackend(w, "p-mom");
    const h = await mai.claimDevice(DEMO_CODE, "r");
    await mom.joinHouse((await mai.createInvite(h.id)).code);
    await mom.leaveHouse(h.id);
    expect(w.houses.get(h.id)!.activity[0]).toMatchObject({ personId: "p-mom", text: "ออกจากบ้าน" });
  });
  it("sensor ticks react to a cooking burst and the fan answers", async () => {
    const { w } = mk();
    const mai = mockBackend(w, "p-mai");
    const h = await mai.claimDevice(DEMO_CODE, "r");
    w.cook(); for (let i = 0; i < 5; i++) w.tick();
    const x = w.houses.get(h.id)!;
    expect(x.reading.pm25!).toBeGreaterThan(20);
    expect(x.device.fanPct).toBeGreaterThanOrEqual(45);
  });
});
