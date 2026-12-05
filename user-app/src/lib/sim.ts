import type { World } from "./world";

export const onOff = (on: boolean) => (on ? "เปิดอยู่" : "ปิด");

export function duration(sec: number): string {
  const m = Math.floor(sec / 60), s = sec % 60;
  return m > 0 ? `${m} นาที ${s} วินาที` : `${s} วินาที`;
}

export interface SimState { cooking: boolean; online: boolean; offlineFor: number | null }

export function simState(world: World): SimState {
  const h = [...world.houses.values()][0];
  return { cooking: world.cooking, online: h ? h.device.online : true, offlineFor: h ? world.offlineFor(h.id) : null };
}

export const toggleCooking = (world: World) => world.setCooking(!world.cooking);
export function toggleOnline(world: World) {
  const h = [...world.houses.values()][0];
  if (h) world.setOnline(h.id, !h.device.online);
}

export function simChips(st: SimState): string[] {
  const out: string[] = [];
  if (st.cooking) out.push("จำลอง: ทำอาหาร อยู่");
  if (!st.online) out.push("จำลอง: เครื่องหลุด อยู่" + (st.offlineFor !== null ? " " + duration(st.offlineFor) : ""));
  return out;
}
