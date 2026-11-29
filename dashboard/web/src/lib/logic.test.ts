import { describe, expect, it } from "vitest";
import * as L from "./logic.js";
import { demoSeed, startDemo } from "./demo.js";
import { demoStore } from "./store";

describe("domain rules (same module as the plain dashboard and the LINE bot checks)", () => {
  it("PM bands use <= at every edge", () => {
    expect(L.pmBand(15)!.label).toBe("ดีมาก");
    expect(L.pmBand(15.1)!.label).toBe("ดี");
    expect(L.pmBand(75)!.label).toBe("เริ่มมีผลต่อสุขภาพ");
    expect(L.pmBand(null)!.key).toBe("unknown");
  });
  it("offline after 90 s", () => {
    expect(L.isStale(1000, 1090)).toBe(false);
    expect(L.isStale(1000, 1091)).toBe(true);
  });
  it("config validation", () => {
    expect(L.validateConfig({ pm_alert: "35", fan_mode: "auto", night_start: "22:00", night_end: "06:00" }).ok).toBe(true);
    expect(L.validateConfig({ pm_alert: "2", fan_mode: "auto", night_start: "22:00", night_end: "06:00" }).errors.pm_alert).toBeTruthy();
    expect(L.validateConfig({ pm_alert: "35", fan_mode: "manual", manual_fan_pct: "120", night_start: "22:00", night_end: "06:00" }).errors.manual_fan_pct).toBeTruthy();
  });
  it("link code alphabet and claim code", () => {
    for (let i = 0; i < 100; i++) expect(L.newLinkCode()).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
    expect(L.normalizeClaimCode("ab12cd34")).toBe("AB12-CD34");
    expect(L.normalizeClaimCode("short")).toBeNull();
  });
  it("7 days reads the 15-minute series", () => {
    expect(L.HISTORY_SERIES["7d"]).toBe("node1_m15");
    expect(L.HISTORY_LIMITS["7d"]).toBe(672);
  });
});

describe("demo store (no network)", () => {
  it("serves seeded data and handles a ui_cmd like the fake unit", async () => {
    const now = Math.floor(Date.now() / 1000);
    const seed = demoSeed(now);
    const store = demoStore(seed);
    const cfg = await store.get(`devices/${seed.deviceId}/config`);
    expect(cfg.pm_alert).toBe(35);
    await store.update(`devices/${seed.deviceId}/config`, { pm_alert: 50 });
    expect((await store.get(`devices/${seed.deviceId}/config/pm_alert`))).toBe(50);
    const { key } = await store.push(`devices/${seed.deviceId}/ui_cmd`, { cmd: "aim_person" });
    expect(await store.get(`devices/${seed.deviceId}/ui_cmd/${key}`)).toBeTruthy();
    const timer = startDemo(store, seed.deviceId);
    clearInterval(timer);
    expect(await store.get(`devices/${seed.deviceId}/telemetry/node1/latest`)).toBeTruthy();
  });
});
