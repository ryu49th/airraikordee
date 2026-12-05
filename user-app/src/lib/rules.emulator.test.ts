// Runs the real adapter against a database emulator that has the deployed rules loaded.
// RTDB_EMULATOR=127.0.0.1:19000 RULES_FILE=../dashboard/database.rules.json npx vitest run src/lib/rules.emulator.test.ts
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { deleteApp, initializeApp } from "firebase/app";
import { connectDatabaseEmulator, getDatabase, goOffline, ref, set } from "firebase/database";
import { activeDeviceOf } from "./activeDevice";
import { FirebaseBackend } from "./firebaseBackend";

vi.mock("./outdoorPm25", () => ({ outdoorPm25: { get: () => null, subscribe: () => () => {} } }));

const host = process.env.RTDB_EMULATOR;
const D = "airraikordee-01";

describe.skipIf(!host)("adapter on the current rules", () => {
  const [h, p] = (host ?? "x:0").split(":");
  const admin = (path: string, method: string, body?: string) => fetch(`http://${host}/${path}.json?ns=demo`, { method, headers: { Authorization: "Bearer owner" }, body });
  const apps: ReturnType<typeof initializeApp>[] = [];
  const as = (uid: string, email: string) => {
    const app = initializeApp({ databaseURL: `http://${host}?ns=demo`, projectId: "demo" }, uid + apps.length);
    apps.push(app);
    const db = getDatabase(app);
    connectDatabaseEmulator(db, h, Number(p), { mockUserToken: { sub: uid, user_id: uid, email } });
    return db;
  };

  beforeAll(async () => {
    await fetch(`http://${host}/.settings/rules.json?ns=demo`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: readFileSync(process.env.RULES_FILE!) });
    await admin("", "DELETE");
    await admin("claims/AB12-CD34", "PUT", JSON.stringify({ deviceId: D, used: false }));
    await admin(`devices/${D}/telemetry/node1/latest`, "PUT", JSON.stringify({ ts: Math.floor(Date.now() / 1000), pm25: 17, fan_pct: 40 }));
    return async () => { for (const a of apps) { goOffline(getDatabase(a)); await deleteApp(a); } };
  });

  it("claims with a LINE account, reads live values, writes settings, and keeps others out", async () => {
    const uid = "line:U0123456789abcdef0123456789abcdef";
    const callables = {
      leaveDevice: async () => ({ ok: true, released: false }),
      claimDevice: async ({ code, room }: { code: string; room: string }) => {
        const claim = await (await admin(`claims/${code}`, "GET")).json();
        if (!claim || claim.used) throw new Error("Claim unavailable");
        await admin(`users/${uid}/devices/${D}`, "PUT", JSON.stringify({ code, room }));
        await admin(`devices/${D}/owner_uid`, "PUT", JSON.stringify(uid));
        await admin(`devices/${D}/members`, "PUT", JSON.stringify({ [uid]: true, U2: true }));
        await admin(`claims/${code}/used`, "PUT", "true");
        return { deviceId: D };
      },
    };
    const be = new FirebaseBackend(as(uid, "u0123@line.airraikordee.example"), uid, { name: "ผู้ใช้", color: 160 }, callables);
    expect(await be.houses()).toEqual([]);
    const house = await be.claimDevice("AB12-CD34", "ห้องนอน");
    expect(house.id).toBe(D);
    expect((await be.houses()).map((x) => x.id)).toEqual([D]);
    expect(await activeDeviceOf(be)).toEqual({ status: "found", id: D });
    const seen = await new Promise<import("./backend").House>((resolve, reject) => {
      const off = be.watchHouse(D, (x) => { resolve(x); queueMicrotask(off); }, reject);
    });
    expect(seen.reading.pm25).toBe(17);
    expect(seen.device.room).toBe("ห้องนอน");
    expect(seen.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ personId: uid, role: "owner" }),
      expect.objectContaining({ personId: "U2", role: "member" }),
    ]));
    await be.setFan(D, "strong");
    await be.setNight(D, { start: "22:00", end: "06:00" });
    await be.setPmAlert(D, 40);
    await be.resetFilter(D);
    await expect(be.causeFeedback(D, 1800000000, true)).resolves.toBe(false);
    await expect(be.causeFeedback(D, 1800000000, false)).resolves.toBe(true);
    expect(await (await admin(`devices/${D}/activity`, "GET")).json()).toBeNull();
    expect(await be.history(D, "7d")).toEqual([]);
    expect(await be.alerts(D)).toEqual([]);
    const cfg = await (await admin(`devices/${D}/config`, "GET")).json();
    expect(cfg).toMatchObject({ fan_mode: "manual", manual_fan_pct: 100, pm_alert: 40, updated_by: uid });
    await expect(be.claimDevice("AB12-CD34", "x")).rejects.toThrow();
    const other = new FirebaseBackend(as("U2", "other@example.com"), "U2", { name: "b", color: 1 }, callables);
    expect(await other.houses()).toEqual([]);
    await expect(other.claimDevice("AB12-CD34", "x")).rejects.toThrow();
    await admin("users/U2/devices/old-link", "PUT", JSON.stringify({ code: "stale" }));
    expect(await activeDeviceOf(other)).toEqual({ status: "missing" });
    await expect(set(ref(as("U3", "c@example.com"), `devices/${D}/config/pm_alert`), 50)).rejects.toThrow();
  });

  it("lets an email account make the typed LINE code", async () => {
    const db = as("E1", "e@example.com");
    await expect(set(ref(db, "users/E1/linkcode"), "K7Q2M9XR")).resolves.toBeUndefined();
    await expect(set(ref(db, "users/E1/linkcode_ts"), Math.floor(Date.now() / 1000))).resolves.toBeUndefined();
  });
});
