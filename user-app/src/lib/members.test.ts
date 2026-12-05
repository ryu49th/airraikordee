import { describe, expect, it } from "vitest";
import type { Member } from "./backend";
import { DEMO_CODE, World } from "./world";
import { FULL_MESSAGE, MEMBER_CAP, filterMembers, isFull, topMembers } from "./members";

const mk = (n: number): { members: Member[]; activity: any[]; people: Record<string, any> } => {
  const members: Member[] = Array.from({ length: n }, (_, i) => ({ personId: "p" + i, role: i === 0 ? "owner" : "member", joinedTs: 1000 + i, online: true }));
  return { members, activity: [], people: Object.fromEntries(members.map((m, i) => [m.personId, { id: m.personId, name: "คน" + i, color: i }])) };
};

describe("header avatars with many members", () => {
  it.each([[1, 1, 0], [3, 3, 0], [4, 3, 1], [8, 3, 5]])("%i members -> %i avatars, +%i", (n, shown, more) => {
    const r = topMembers(mk(n));
    expect(r.shown.length).toBe(shown); expect(r.more).toBe(more);
  });
  it("owner first, then the most recently active", () => {
    const h = mk(5);
    h.activity = [{ id: "a", ts: 9000, personId: "p4", text: "x" }, { id: "b", ts: 5000, personId: "p2", text: "y" }];
    expect(topMembers(h).shown.map((m) => m.personId)).toEqual(["p0", "p4", "p2"]);
  });
});

describe("members search with long names", () => {
  it("matches parts of a very long name, ignores case and spaces around the query", () => {
    const h = mk(8);
    h.people.p3.name = "ก".repeat(30) + " Supercalifragilistic";
    expect(filterMembers(h, "  SUPERCALI ").map((m) => m.personId)).toEqual(["p3"]);
    expect(filterMembers(h, "").length).toBe(8);
    expect(filterMembers(h, "ไม่มีชื่อนี้")).toEqual([]);
  });
});

describe("house cap", () => {
  it("is 8 and the 9th person gets a clear message from join and invite", () => {
    expect(MEMBER_CAP).toBe(8); expect(isFull(7)).toBe(false); expect(isFull(8)).toBe(true);
    const w = new World({ now: () => 1_800_000_000 });
    const h = w.createHouse("p-mai", DEMO_CODE, "ห้อง");
    for (let i = 1; i < MEMBER_CAP; i++) {
      h.invite = null; const live = w.houses.get(h.id)!;
      live.invite = { code: "CODE" + i, expiresTs: 1_800_000_000 + 600 };
      w.join("person-" + i, "CODE" + i);
    }
    expect(w.houses.get(h.id)!.members.length).toBe(MEMBER_CAP);
    const live = w.houses.get(h.id)!; live.invite = { code: "LAST01", expiresTs: 1_800_000_000 + 600 };
    expect(() => w.join("person-9", "LAST01")).toThrow(FULL_MESSAGE);
    expect(FULL_MESSAGE).toContain("เต็มแล้ว");
  });
});
