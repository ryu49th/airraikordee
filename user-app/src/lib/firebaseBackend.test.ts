import type { Database } from "firebase/database";
import { push, update } from "firebase/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "./backend";
import { FirebaseBackend } from "./firebaseBackend";

vi.mock("firebase/database", () => ({
  ref: (_db: Database, path = "") => path,
  update: vi.fn(async () => {}),
  push: vi.fn(() => Object.assign(Promise.resolve(), { key: "entry" })),
}));

const be: Backend = new FirebaseBackend({} as Database, "uid", { name: "ทดสอบ", color: 0 }, {
  claimDevice: vi.fn(),
  leaveDevice: vi.fn(),
});

beforeEach(() => vi.clearAllMocks());

describe("Firebase writes", () => {
  it("keeps household management unavailable without attempting writes", async () => {
    expect(be.householdEditing).toBe(false);
    for (const attempt of [
      be.joinHouse("invite"),
      be.createInvite("device"),
      be.rename("device", { room: "ห้อง" }),
      be.removeMember("device", "target"),
      be.transferOwner("device", "target"),
    ]) {
      await expect(attempt).rejects.toMatchObject({ code: "denied" });
    }
    expect(update).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("writes device settings and commands directly", async () => {
    await be.setFan("device", "auto");
    await be.setPmAlert("device", 40);
    await be.setNight("device", { enabled: false, fanMax: 20, start: "22:30", end: "06:30" });
    await be.resetFilter("device");

    expect(vi.mocked(update).mock.calls.map(([, changes]) => Object.keys(changes).sort())).toEqual([
      ["fan_mode", "manual_fan_pct", "updated_by", "updated_ts"].map((key) => `devices/device/config/${key}`),
      ["pm_alert", "updated_by", "updated_ts"].map((key) => `devices/device/config/${key}`),
      ["night_end", "night_start", "updated_by", "updated_ts"].map((key) => `devices/device/config/${key}`),
      ["devices/device/ui_cmd/entry"],
    ]);
    expect(push).toHaveBeenCalledExactlyOnceWith("devices/device/ui_cmd");
  });

  it("reports whether cause feedback was written", async () => {
    await expect(be.causeFeedback("device", 123, true)).resolves.toBe(false);
    expect(push).not.toHaveBeenCalled();
    await expect(be.causeFeedback("device", 123, false)).resolves.toBe(true);
    expect(push).toHaveBeenCalledExactlyOnceWith("devices/device/feedback", { cause_ts: 123, correct: false });
  });
});
