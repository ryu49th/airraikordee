import type { House, Member } from "./backend";

export const MEMBER_CAP = 8;
export const SEARCH_FROM = 8;
export const FULL_MESSAGE = `บ้านนี้เต็มแล้ว (สมาชิกครบ ${MEMBER_CAP} คน) ให้เจ้าของเชิญคนออกก่อนจึงเพิ่มคนใหม่ได้`;

export const isFull = (count: number, cap = MEMBER_CAP) => count >= cap;

export function topMembers(house: Pick<House, "members" | "activity">, n = 3): { shown: Member[]; more: number } {
  const last = new Map<string, number>();
  for (const a of house.activity) last.set(a.personId, Math.max(last.get(a.personId) ?? 0, a.ts));
  const key = (m: Member) => Math.max(last.get(m.personId) ?? 0, m.joinedTs);
  const sorted = [...house.members].sort((a, b) => (a.role === b.role ? 0 : a.role === "owner" ? -1 : 1) || key(b) - key(a));
  return { shown: sorted.slice(0, n), more: Math.max(0, sorted.length - n) };
}

export function filterMembers(house: Pick<House, "members" | "people">, q: string): Member[] {
  const s = q.trim().toLowerCase();
  if (!s) return house.members;
  return house.members.filter((m) => (house.people[m.personId]?.name ?? "").toLowerCase().includes(s));
}
