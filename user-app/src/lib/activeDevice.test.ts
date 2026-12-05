import { describe, expect, it, vi } from "vitest";
import { activeDeviceOf } from "./activeDevice";

function backend(links: string[], existing: string[]) {
  return {
    houses: async () => links.map((id) => ({ id })),
    deviceExists: vi.fn(async (id: string) => existing.includes(id)),
  };
}

describe("activeDeviceOf", () => {
  it.each([
    [["fan"], ["fan"]],
    [["fan", "other"], ["fan", "other"]],
    [["stale", "fan", "extra"], ["fan"]],
  ])("resolves the active device from %j", async (links, existing) => {
    expect(await activeDeviceOf(backend(links, existing))).toEqual({ status: "found", id: "fan" });
  });

  it("reports a missing device when the link is stale", async () => {
    expect(await activeDeviceOf(backend(["stale"], []))).toEqual({ status: "missing" });
  });

  it("sends an account without links to registration", async () => {
    const be = backend([], []);
    expect(await activeDeviceOf(be)).toEqual({ status: "none" });
    expect(be.deviceExists).not.toHaveBeenCalled();
  });

  it("lets the app show a retry when reading a device fails", async () => {
    const be = backend(["fan"], ["fan"]);
    be.deviceExists.mockRejectedValue(new Error("offline"));
    await expect(activeDeviceOf(be)).rejects.toThrow("offline");
  });
});
