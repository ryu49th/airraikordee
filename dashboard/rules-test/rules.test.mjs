import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { ref, set, get, update, push, remove } from "firebase/database";
import { readFileSync } from "fs";
import test from "node:test";

const DEV = "airraikordee-01", OTHER = "airraikordee-02";
const DEVMAIL = `device-${DEV}@devices.airraikordee.example`;
const [HOST, PORT] = (process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000").split(":");
let env;
test.before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-ab", database: { host: HOST, port: Number(PORT), rules: readFileSync(new URL("../database.rules.json", import.meta.url), "utf8") } });
  await env.withSecurityRulesDisabled(async (c) => {
    const d = c.database();
    await set(ref(d, "claims/AB12CD34"), { deviceId: DEV, used: false });
    await set(ref(d, "claims/ZZ99YY88"), { deviceId: OTHER, used: false });
    await set(ref(d, "users/owner1/devices/" + DEV), { code: "AB12CD34" });
    await set(ref(d, "claims/AB12CD34/used"), true);
    await set(ref(d, `devices/${DEV}/config`), { pm_alert: 35 });
    await set(ref(d, `devices/${DEV}/telemetry/node1/latest`), { ts: 1 });
    await set(ref(d, `devices/${DEV}/ui_cmd/k1`), { ts: 1, by: "owner1", cmd: "reset_fault" });
    await set(ref(d, `devices/${OTHER}/telemetry/node1/latest`), { ts: 1 });
    for (const uid of ["unverified", "mail1", "mail5", "line:Uself"]) await set(ref(d, `users/${uid}/devices/${DEV}`), { code: "AB12CD34" });
    await set(ref(d, "lineLinks/Ulinked"), { uid: "mail1", ts: 1 });
    await set(ref(d, "lineLinks/Uelse"), { uid: "someone", ts: 1 });
    await set(ref(d, "session_cutoff/mail5"), 1000);
    await set(ref(d, "lineLinks/Umail5"), { uid: "mail5", ts: 1 });
    await set(ref(d, "session_cutoff/devuid"), 9e9);
  });
});
test.after(async () => env.cleanup());
const password = (email, verified = true) => ({ email, email_verified: verified, firebase: { sign_in_provider: "password" } });
const owner = () => env.authenticatedContext("owner1", password("o1@example.com")).database();
const stranger = () => env.authenticatedContext("stranger", password("s@example.com")).database();
// The gateway signs in with email and password and its address is never verified.
const device = () => env.authenticatedContext("devuid", password(DEVMAIL, false)).database();
const anon = () => env.unauthenticatedContext().database();

test("owner reads own unit", () => assertSucceeds(get(ref(owner(), `devices/${DEV}/telemetry/node1/latest`))));
test("owner cannot read another unit", () => assertFails(get(ref(owner(), `devices/${OTHER}/telemetry/node1/latest`))));
test("stranger denied read", () => assertFails(get(ref(stranger(), `devices/${DEV}/telemetry/node1/latest`))));
test("unauthenticated denied read", () => assertFails(get(ref(anon(), `devices/${DEV}/telemetry/node1/latest`))));
test("unauthenticated denied write", () => assertFails(set(ref(anon(), `devices/${DEV}/config/pm_alert`), 40)));
test("owner writes config (dashboard update)", () => assertSucceeds(update(ref(owner(), `devices/${DEV}/config`), { pm_alert: 40, fan_mode: "manual", manual_fan_pct: 50, night_start: "22:00", night_end: "06:00" })));
test("owner config out of range denied", () => assertFails(update(ref(owner(), `devices/${DEV}/config`), { pm_alert: 900 })));
test("owner config bad HH:MM denied", () => assertFails(update(ref(owner(), `devices/${DEV}/config`), { night_start: "25:00" })));
test("owner config unknown field denied", () => assertFails(update(ref(owner(), `devices/${DEV}/config`), { evil: 1 })));
test("stranger cannot write config", () => assertFails(update(ref(stranger(), `devices/${DEV}/config`), { pm_alert: 40 })));
test("owner cannot write telemetry", () => assertFails(set(ref(owner(), `devices/${DEV}/telemetry/node1/latest`), { ts: 5, pm25: 10 })));
test("owner cannot write alerts or health", async () => {
  await assertFails(set(ref(owner(), `devices/${DEV}/health`), { node1_online: true }));
  await assertFails(set(ref(owner(), `devices/${DEV}/alerts/k`), { ts: 1, level: "warn", title: "t", text: "x" }));
});
test("device writes telemetry via multi-path PATCH", () => assertSucceeds(update(ref(device(), `devices/${DEV}`), {
  "telemetry/node1/latest": { ts: 10, pm25: 17, pm25_corrected: 14.2, pm10: 22, fan_pct: 40, fan_rpm: 1180, pan_deg: 10, tilt_deg: 5, person: true, mode: "idle" },
  "env/latest": { ts: 10, temp_c: 29, rh: 70, pressure_hpa: 1008 },
  "history/node1/1794383700": { ts: 10, pm25: 17, temp_c: 29, rh: 70, fan_pct: 40 },
  "alerts/0001794383760001": { ts: 10, level: "warn", title: "PM2.5 สูง", text: "x", sent_to: ["discord"] },
  "health": { node1_online: true, node2_online: false, cpu_temp_c: 50, pending_rows: 0, last_upload_ts: 9, filter_hours: 1, pms_hours: 2 },
  "state": { mode: "idle", fan_pct: 25, target: { pan_deg: 1, tilt_deg: 2 }, alerts: ["pm_high"] },
  "cause/latest": { ts: 10, cause: "cooking", confidence: 0.7, source: "rules", advice_th: "x" }
})));
test("device wrong type denied", () => assertFails(update(ref(device(), `devices/${DEV}`), { "telemetry/node1/latest": { ts: "x" } })));
test("only the device can advertise a boolean night toggle capability", async () => {
  const path = `devices/${DEV}/health/night_toggle`;
  await assertSucceeds(update(ref(device(), `devices/${DEV}`), { "health/night_toggle": true }));
  await assertSucceeds(get(ref(owner(), path)));
  await assertFails(set(ref(device(), path), "true"));
  await assertFails(set(ref(owner(), path), false));
});
test("owner can disable night mode with a boolean", async () => {
  const path = `devices/${DEV}/config/night_enabled`;
  await assertSucceeds(set(ref(owner(), path), false));
  await assertFails(set(ref(owner(), path), 0));
});
test("device cannot write another unit", () => assertFails(set(ref(device(), `devices/${OTHER}/telemetry/node1/latest`), { ts: 3 })));
test("device cannot write config", () => assertFails(update(ref(device(), `devices/${DEV}/config`), { pm_alert: 10 })));
test("device reads own unit, config, ui_cmd", async () => {
  await assertSucceeds(get(ref(device(), `devices/${DEV}/config`)));
  await assertSucceeds(get(ref(device(), `devices/${DEV}/ui_cmd`)));
});
test("ui_cmd: owner creates", () => assertSucceeds(set(ref(owner(), `devices/${DEV}/ui_cmd/k2`), { ts: 2, by: "owner1", cmd: "reset_filter" })));
test("ui_cmd: by must be own uid", () => assertFails(set(ref(owner(), `devices/${DEV}/ui_cmd/k3`), { ts: 2, by: "other", cmd: "reset_filter" })));
test("ui_cmd: unknown cmd denied", () => assertFails(set(ref(owner(), `devices/${DEV}/ui_cmd/k4`), { ts: 2, by: "owner1", cmd: "format_disk" })));
test("ui_cmd: owner cannot edit existing", () => assertFails(set(ref(owner(), `devices/${DEV}/ui_cmd/k1`), { ts: 9, by: "owner1", cmd: "survey_now" })));
test("ui_cmd: owner cannot delete existing", () => assertFails(remove(ref(owner(), `devices/${DEV}/ui_cmd/k1`))));
test("ui_cmd: device deletes after handling", () => assertSucceeds(remove(ref(device(), `devices/${DEV}/ui_cmd/k1`))));
test("feedback: owner creates (dashboard shape)", () => assertSucceeds(push(ref(owner(), `devices/${DEV}/feedback`), { cause_ts: 5, correct: false, true_cause: "cooking" })));
test("feedback: owner cannot overwrite existing", async () => {
  const r = push(ref(owner(), `devices/${DEV}/feedback`), { cause_ts: 5, correct: true }); await assertSucceeds(r);
  await assertFails(set(r, { cause_ts: 6, correct: false }));
});
test("claim: client writes to membership and claims are denied (the claimDevice callable owns them)", async () => {
  const d = env.authenticatedContext("owner2", password("o2@example.com")).database();
  await assertFails(get(ref(d, "claims/ZZ99YY88")));
  await assertFails(set(ref(d, `users/owner2/devices/${OTHER}`), { code: "ZZ99YY88" }));
  await assertFails(update(ref(d, "claims/ZZ99YY88"), { used: true }));
  await assertFails(update(ref(d), { [`users/owner2/devices/${OTHER}`]: { code: "ZZ99YY88" }, "claims/ZZ99YY88/used": true }));
  await assertFails(set(ref(d, `devices/${OTHER}/members/owner2`), true));
  await assertFails(set(ref(d, `devices/${OTHER}/owner_uid`), "owner2"));
});
test("claim: owner cannot remove or rewrite their own membership link", async () => {
  await assertFails(remove(ref(owner(), `users/owner1/devices/${DEV}`)));
  await assertFails(set(ref(owner(), `users/owner1/devices/${DEV}/room`), "x"));
});
test("claims cannot be listed", () => assertFails(get(ref(stranger(), "claims"))));
test("users cannot read another user's devices", () => assertFails(get(ref(stranger(), "users/owner1/devices"))));
test("deviceSecrets: owner writes discord webhook, cannot read back", async () => {
  await assertSucceeds(set(ref(owner(), `deviceSecrets/${DEV}/discord`), "https://discord.com/api/webhooks/123/abc"));
  await assertFails(get(ref(owner(), `deviceSecrets/${DEV}/discord`)));
});
test("deviceSecrets: wrong prefix denied", () => assertFails(set(ref(owner(), `deviceSecrets/${DEV}/discord`), "https://evil.example/hook")));
test("deviceSecrets: stranger cannot write", () => assertFails(set(ref(stranger(), `deviceSecrets/${DEV}/discord`), "https://discord.com/api/webhooks/1/a")));
test("deviceSecrets: own device reads", () => assertSucceeds(get(ref(device(), `deviceSecrets/${DEV}/discord`))));
test("deviceSecrets: other unit's device denied", () => assertFails(get(ref(env.authenticatedContext("d2", { email: `device-${OTHER}@devices.airraikordee.example` }).database(), `deviceSecrets/${DEV}/discord`))));

// LINE linking (live rules had this before the repo file did)
test("owner writes and reads own link code", async () => {
  await assertSucceeds(set(ref(owner(), "users/owner1/linkcode"), "K7Q2M9XR"));
  await assertSucceeds(get(ref(owner(), "users/owner1/linkcode")));
});
test("another user cannot write or read someone else's link code", async () => {
  await assertFails(set(ref(stranger(), "users/owner1/linkcode"), "XXXXXXXX"));
  await assertFails(get(ref(stranger(), "users/owner1/linkcode")));
});
test("link code must be a short string", async () => {
  await assertFails(set(ref(owner(), "users/owner1/linkcode"), 12345));
  await assertFails(set(ref(owner(), "users/owner1/linkcode"), "x".repeat(65)));
});
test("signed-out cannot touch link codes", () => assertFails(set(ref(anon(), "users/owner1/linkcode"), "K7Q2M9XR")));

const as = (uid, token) => env.authenticatedContext(uid, token).database();
const lineSession = (sub, authTime = 2000) => ({ line_sub: sub, auth_time: authTime, firebase: { sign_in_provider: "custom" } });
const legacyLine = (authTime) => ({ auth_time: authTime, firebase: { sign_in_provider: "custom" } });
const human = [
  ["read the unit", (d, uid) => get(ref(d, `devices/${DEV}/telemetry/node1/latest`))],
  ["write config", (d, uid) => update(ref(d, `devices/${DEV}/config`), { pm_alert: 41, updated_by: uid })],
  ["create feedback", (d, uid) => push(ref(d, `devices/${DEV}/feedback`), { cause_ts: 5, correct: false })],
  ["create ui_cmd", (d, uid) => push(ref(d, `devices/${DEV}/ui_cmd`), { ts: 3, by: uid, cmd: "reset_filter" })],
  ["write deviceSecrets", (d, uid) => set(ref(d, `deviceSecrets/${DEV}/discord`), "https://discord.com/api/webhooks/9/z")],
  ["read own device list", (d, uid) => get(ref(d, `users/${uid}/devices`))],
  ["write link code", (d, uid) => set(ref(d, `users/${uid}/linkcode`), "K7Q2M9XR")],
  ["read own LINE link", (d, uid) => get(ref(d, `users/${uid}/line`))],
];
async function expectAll(ok, uid, token) {
  for (const [, op] of human) await (ok ? assertSucceeds : assertFails)(op(as(uid, token), uid));
}

test("unverified email/password member is denied every human path", () => expectAll(false, "unverified", password("u@example.com", false)));
test("the same member is allowed once the token says verified", () => expectAll(true, "unverified", password("u@example.com", true)));
test("LINE session bound to a current link is allowed without email verification", () =>
  expectAll(true, "mail1", { ...lineSession("Ulinked"), email: "m1@example.com", email_verified: false }));
test("LINE session after unlink (no link) is denied", () => expectAll(false, "mail1", lineSession("Ugone")));
test("LINE session after the LINE user relinked to another account is denied", () => expectAll(false, "mail1", lineSession("Uelse")));
test("a LINE user's own line: account keeps working without a link", () => expectAll(true, "line:Uself", { ...lineSession("Uself"), email: "uself@line.airraikordee.example" }));
test("older custom-token session from before the cutoff is denied", async () => {
  await expectAll(false, "mail5", legacyLine(999));
  await expectAll(false, "mail5", legacyLine(1000));
});
test("cutoff leaves a LINE session that carries a current link alone", () => expectAll(true, "mail5", lineSession("Umail5", 1000)));
test("custom-token session after the cutoff is allowed", () => expectAll(true, "mail5", legacyLine(1001)));
test("cutoff does not touch the member's email/password session", () => expectAll(true, "mail5", { ...password("m5@example.com"), auth_time: 10 }));
test("LINE session for a non-member still reads nothing", () => assertFails(get(ref(as("mail1", lineSession("Ulinked")), `devices/${OTHER}/telemetry/node1/latest`))));

// the device also gets a cutoff stamp, to show it can still upload
for (const [name, ctx] of [["password device", () => device()], ["custom-token device", () => as("devuid", { email: DEVMAIL })]]) {
  test(`hardware unchanged (${name}): writes every uploader path, reads config/ui_cmd/feedback/secrets, deletes ui_cmd`, async () => {
    const d = ctx();
    await assertSucceeds(update(ref(d, `devices/${DEV}`), {
      "telemetry/node1/latest": { ts: 11, pm25: 17, fan_pct: 40 },
      "telemetry/node2/latest": { ts: 11, voltage: 12.1, est_percent: 80 },
      "env/latest": { ts: 11, temp_c: 29, rh: 70 },
      "history/node1/1794383800": { ts: 11, pm25: 17 },
      "alerts/0001794383760002": { ts: 11, level: "crit", title: "t", text: "x" },
      "health": { node1_online: true, node2_online: true, pending_rows: 0, filter_hours: 1, pms_hours: 2 },
      "state": { mode: "idle", fan_pct: 25 },
      "cause/latest": { ts: 11, cause: "cooking", confidence: 0.5, source: "rules", advice_th: "x" },
    }));
    for (const p of ["config", "ui_cmd", "feedback", "health", "alerts"]) await assertSucceeds(get(ref(d, `devices/${DEV}/${p}`)));
    await assertSucceeds(get(ref(d, `deviceSecrets/${DEV}/discord`)));
    await env.withSecurityRulesDisabled(async (c) => set(ref(c.database(), `devices/${DEV}/ui_cmd/hw`), { ts: 1, by: "owner1", cmd: "survey_now" }));
    await assertSucceeds(remove(ref(d, `devices/${DEV}/ui_cmd/hw`)));
    await assertFails(update(ref(d, `devices/${DEV}/config`), { pm_alert: 10 }));
    await assertFails(get(ref(d, `devices/${OTHER}/config`)));
    await assertFails(get(ref(d, "claims/AB12CD34")));
  });
}
