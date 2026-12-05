import type { House, Member, Person, Role } from "./backend";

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

type StoredMember = true | { role?: Role; name?: string; photo?: string; color?: number; joinedTs?: number };

export function readHouseMembers(me: Person, stored: Record<string, StoredMember> | null, ownerUid?: string): Pick<House, "members" | "people"> {
  const ids = new Set(Object.keys(stored ?? {}));
  if (ownerUid) ids.add(ownerUid);
  if (ids.size === 0) {
    return { members: [{ personId: me.id, role: "owner", joinedTs: 0, online: false }], people: { [me.id]: me } };
  }

  const members: Member[] = [];
  const people: [string, Person][] = [];
  for (const id of ids) {
    const value = stored?.[id];
    const details = typeof value === "object" ? value : undefined;
    const role = ownerUid ? (ownerUid === id ? "owner" : "member") : details?.role ?? "member";
    members.push({ personId: id, role, joinedTs: details?.joinedTs ?? 0, online: false });
    people.push([id, {
      id,
      name: details?.name ?? (id === me.id ? me.name : `สมาชิก ${members.length}`),
      color: details?.color ?? (id === me.id ? me.color : 200),
      photo: details?.photo ?? (id === me.id ? me.photo : undefined),
    }]);
  }
  return { members, people: Object.fromEntries(people) };
}
