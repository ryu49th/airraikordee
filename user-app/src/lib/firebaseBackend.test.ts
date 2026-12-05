import type { Database } from "firebase/database";
import { onValue, push, update } from "firebase/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "./backend";
import { FirebaseBackend } from "./firebaseBackend";

vi.mock("firebase/database", () => ({
  ref: (_db: Database, path = "") => path,
  onValue: vi.fn((path: string, listener: (snapshot: { val: () => unknown }) => void) => {
    listener({ val: () => path.endsWith("telemetry/node1/latest") ? { ts: Math.floor(Date.now() / 1000), pm25: 17 } : null });
    return () => {};
  }),
  query: (path: string) => path,
  orderByKey: vi.fn(),
  limitToLast: vi.fn(),
  update: vi.fn(async () => {}),
  push: vi.fn(() => Object.assign(Promise.resolve(), { key: "entry" })),
}));

const be: Backend = new FirebaseBackend({} as Database, "uid", { name: "ทดสอบ", color: 0 }, {
  claimDevice: vi.fn(),
  leaveDevice: vi.fn(),
});

beforeEach(() => vi.clearAllMocks());

it("publishes device data during an outdoor request and updates it independently on recovery", async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json({ current: { pm2_5: 46.3 } }));
  vi.stubGlobal("fetch", fetchMock);
  const seen = vi.fn();
  const onError = vi.fn();
  const stop = be.watchHouse("device", seen, onError);
  try {
    expect(seen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      reading: expect.objectContaining({ pm25: 17, outdoorPm25: null }),
      device: expect.objectContaining({ online: true }),
    }));
    const initial = seen.mock.calls[0][0];
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(seen).toHaveBeenLastCalledWith({ ...initial, reading: { ...initial.reading, outdoorPm25: 46.3 } });
    expect(onError).not.toHaveBeenCalled();
  } finally {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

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
      ["night_enabled", "night_end", "night_start", "updated_by", "updated_ts"].map((key) => `devices/device/config/${key}`),
      ["devices/device/ui_cmd/entry"],
    ]);
    expect(push).toHaveBeenCalledExactlyOnceWith("devices/device/ui_cmd");
  });

  it("writes either night toggle value on its own with config metadata", async () => {
    await be.setNight("device", { enabled: false });
    await be.setNight("device", { enabled: true });

    expect(vi.mocked(update).mock.calls).toEqual([false, true].map((enabled) => ["", {
      "devices/device/config/night_enabled": enabled,
      "devices/device/config/updated_by": "uid",
      "devices/device/config/updated_ts": expect.any(Number),
    }]));
  });

  it("reports whether cause feedback was written", async () => {
    await expect(be.causeFeedback("device", 123, true)).resolves.toBe(false);
    expect(push).not.toHaveBeenCalled();
    await expect(be.causeFeedback("device", 123, false)).resolves.toBe(true);
    expect(push).toHaveBeenCalledExactlyOnceWith("devices/device/feedback", { cause_ts: 123, correct: false });
  });
});

it.each([null, { night_toggle: "true" }, { night_toggle: true }])("reads night capability from health %j", (health) => {
  vi.mocked(onValue).mockImplementation((ref, receive) => {
    const value = String(ref) === "devices/device/health" ? health : null;
    receive({ val: () => value } as Parameters<typeof receive>[0]);
    return () => {};
  });
  const receive = vi.fn();
  be.watchHouse("device", receive)();
  expect(receive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    device: expect.objectContaining({ nightToggle: health?.night_toggle === true, nightEnabled: true }),
  }));
});
