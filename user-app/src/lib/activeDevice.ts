import type { Backend } from "./backend";

export type ActiveDevice =
  | { status: "none" | "missing" }
  | { status: "found"; id: string };

export async function activeDeviceOf(be: Pick<Backend, "houses" | "deviceExists">): Promise<ActiveDevice> {
  const links = await be.houses();
  if (links.length === 0) return { status: "none" };

  // users/<uid>/selected_device is reserved for a future device picker.
  for (const { id } of links) {
    if (await be.deviceExists(id)) return { status: "found", id };
  }
  return { status: "missing" };
}
