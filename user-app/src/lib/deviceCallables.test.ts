import type { Database } from "firebase/database";
import { describe, expect, it, vi } from "vitest";
import { FirebaseBackend } from "./firebaseBackend";
import { ALREADY_HAS_DEVICE } from "./backend";

function backend() {
  const claimDevice = vi.fn(async () => ({ deviceId: "fan" }));
  const leaveDevice = vi.fn(async () => ({ ok: true, released: false }));
  const be = new FirebaseBackend({} as Database, "uid", { name: "ทดสอบ", color: 160 }, { claimDevice, leaveDevice });
  return { be, claimDevice, leaveDevice };
}

describe("callable claims", () => {
  it("normalizes input and consumes the returned device ID without a database write", async () => {
    const { be, claimDevice } = backend();
    await expect(be.claimDevice("ab12cd34", " ห้องนอน ")).resolves.toEqual({ id: "fan" });
    expect(claimDevice).toHaveBeenCalledWith({ code: "AB12-CD34", room: "ห้องนอน" });
  });

  it("rejects malformed codes before calling Firebase", async () => {
    const { be, claimDevice } = backend();
    await expect(be.claimDevice("x", "ห้องนอน")).rejects.toMatchObject({ code: "bad_code" });
    expect(claimDevice).not.toHaveBeenCalled();
  });

  it.each([
    ["already_has_device", ALREADY_HAS_DEVICE],
    ["bad_code", "ไม่พบรหัสนี้"],
    ["code_used", "รหัสนี้ถูกใช้ลงทะเบียนแล้ว"],
  ])("shows friendly text for %s", async (reason, message) => {
    const { be, claimDevice } = backend();
    claimDevice.mockRejectedValue({ code: "functions/failed-precondition", details: { reason } });
    await expect(be.claimDevice("AB12-CD34", "ห้องนอน")).rejects.toMatchObject({ code: reason, message });
  });
});

describe("callable removal", () => {
  it.each([
    { action: "leave" },
    { action: "transfer", newOwnerUid: "member" },
    { action: "deleteForAll" },
  ] as const)("sends $action without a client database write", async (choice) => {
    const { be, leaveDevice } = backend();
    await expect(be.leaveDevice("fan", choice)).resolves.toEqual({ ok: true, released: false });
    expect(leaveDevice).toHaveBeenCalledWith({ deviceId: "fan", ...choice });
  });

  it.each(["owner_has_members", "not_member"])("maps %s to an actionable error", async (reason) => {
    const { be, leaveDevice } = backend();
    leaveDevice.mockRejectedValue({ code: "functions/failed-precondition", details: { reason } });
    await expect(be.leaveDevice("fan", { action: "leave" })).rejects.toMatchObject({ code: reason });
  });
});
