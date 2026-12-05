import type { House, LeaveChoice } from "./backend";

export const DETACHED_NOTICE = "ถอดเครื่องแล้ว หากจะลงทะเบียนเครื่องนี้อีกครั้ง ให้ขอรหัสใหม่จากทีมงาน";

export function detachChoice(
  house: Pick<House, "members" | "device">,
  uid: string,
  action: LeaveChoice["action"],
  newOwnerUid: string,
  typedRoom: string,
): LeaveChoice | null {
  const me = house.members.find((m) => m.personId === uid);
  if (!me) return null;
  const owner = me.role === "owner";
  if (action === "leave") return owner && house.members.length > 1 ? null : { action };
  if (!owner) return null;
  if (action === "transfer") {
    return house.members.some((m) => m.role === "member" && m.personId === newOwnerUid)
      ? { action, newOwnerUid }
      : null;
  }
  return typedRoom.trim() === house.device.room ? { action } : null;
}
