import type { Database } from "firebase/database";
import { describe, expect, it, vi } from "vitest";
import { FirebaseBackend } from "./firebaseBackend";
import { ALREADY_HAS_DEVICE } from "./backend";

function backend() {
  const claimDevice = vi.fn(async () => ({ deviceId: "fan" }));
  const be = new FirebaseBackend({} as Database, "uid", { name: "ทดสอบ", color: 160 }, { claimDevice });
  return { be, claimDevice };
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
