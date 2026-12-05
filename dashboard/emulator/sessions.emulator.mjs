// Run: npm run sessions (needs Java 21)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { SECRET, FAKE_PORT } from "./fake-env.mjs";
const EMU_PASS = ["emulator", "only", "pw"].join("-");

const NS = "demo-ab";
const DB = "http://127.0.0.1:9000";
const AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/";
const FN = "http://127.0.0.1:5001/demo-ab/asia-southeast1/";
const DEV = "airraikordee-01";

const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.writeHead(200, { "Content-Type": "application/json" });
    const m = req.url === "/oauth2/v2.1/verify" && (new URLSearchParams(body).get("id_token") || "").match(/^good-(.+)$/);
    res.end(JSON.stringify(m ? { sub: m[1] } : {}));
  });
});

const json = async (url, opts = {}) => {
  const r = await fetch(url, opts);
  const text = await r.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* plain text */ }
  return { status: r.status, body };
};
const post = (url, data, headers = {}) => json(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data) });
const db = (method, path, value, token = "owner") => {
  const url = `${DB}/${path}.json?ns=${NS}` + (token === "owner" ? "" : "&auth=" + token);
  return json(url, { method, headers: token === "owner" ? { Authorization: "Bearer owner" } : {}, body: value === undefined ? undefined : JSON.stringify(value) });
};
const signIn = async (email) => (await post(AUTH + "accounts:signInWithPassword?key=fake", { email, password: EMU_PASS, returnSecureToken: true })).body;
async function account(email, verified) {
  const r = await post(AUTH + "accounts:signUp?key=fake", { email, password: EMU_PASS, returnSecureToken: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  if (!verified) return r.body;
  await post(AUTH + `projects/${NS}/accounts:update`, { localId: r.body.localId, emailVerified: true }, { Authorization: "Bearer owner" });
  return signIn(email);
}
const call = (name, data, idToken) => post(FN + name, { data }, idToken ? { Authorization: "Bearer " + idToken } : {});
async function webhook(userId, ev) {
  const body = JSON.stringify({ events: [{ replyToken: "rt", source: { type: "user", userId }, ...ev }] });
  return fetch(FN + "lineWebhook", { method: "POST", body, headers: { "Content-Type": "application/json", "x-line-signature": crypto.createHmac("sha256", SECRET).update(body).digest("base64") } });
}
const say = (userId, text) => webhook(userId, { type: "message", message: { type: "text", text } });
async function lineSession(sub) {
  const r = await post(FN + "lineLogin", { idToken: "good-" + sub });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (await post(AUTH + "accounts:signInWithCustomToken?key=fake", { token: r.body.token, returnSecureToken: true })).body.idToken;
}
async function link(uid, idToken, sub, code) {
  assert.equal((await db("PATCH", `users/${uid}`, { linkcode: code, linkcode_ts: Math.floor(Date.now() / 1000) }, idToken)).status, 200);
  await say(sub, "เชื่อม " + code);
  assert.equal((await db("GET", `lineLinks/${sub}`)).body?.uid, uid);
}
const readUnit = async (t) => (await db("GET", `devices/${DEV}/telemetry/node1/latest`, undefined, t)).status;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = async (name, fn) => { await fn(); console.log("ok -", name); };

await new Promise((r) => fake.listen(FAKE_PORT, "127.0.0.1", r));
try {
  const now = Math.floor(Date.now() / 1000);
  const rules = await readFile(new URL("../database.rules.json", import.meta.url), "utf8");
  assert.equal((await json(`${DB}/.settings/rules.json?ns=${NS}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: rules })).status, 200);
  await db("PUT", "", null);
  await db("PUT", "claims/AB12-CD34", { deviceId: DEV, used: false });

  const device = await account(`device-${DEV}@devices.airraikordee.example`, false);
  const unverified = await account(`late-${now}@example.com`, false);
  const owner = await account(`owner-${now}@example.com`, true);
  const uid = owner.localId;

  await step("hardware account writes and reads its unit as before, and cannot use the callables", async () => {
    assert.equal((await db("PATCH", `devices/${DEV}`, { "telemetry/node1/latest": { ts: now, pm25: 12 }, "health": { node1_online: true, pending_rows: 0, filter_hours: 1, pms_hours: 1 } }, device.idToken)).status, 200);
    assert.equal((await db("GET", `devices/${DEV}/config`, undefined, device.idToken)).status, 200);
    assert.equal((await call("claimDevice", { code: "AB12-CD34" }, device.idToken)).status, 403);
  });

  await step("direct client claims are refused; an unverified email account cannot claim", async () => {
    assert.equal((await db("GET", "claims/AB12-CD34", undefined, owner.idToken)).status, 401);
    assert.equal((await db("PUT", `users/${uid}/devices/${DEV}`, { code: "AB12-CD34" }, owner.idToken)).status, 401);
    assert.equal((await db("PATCH", "claims/AB12-CD34", { used: true }, owner.idToken)).status, 401);
    const r = await call("claimDevice", { code: "AB12-CD34" }, unverified.idToken);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.error.details.reason, "email_unverified");
    assert.equal((await call("claimDevice", { code: "AB12-CD34" })).status, 401);
    assert.equal((await db("GET", "claims/AB12-CD34/used")).body, false);
  });

  await step("a verified owner claims through the callable and reads the unit", async () => {
    const r = await call("claimDevice", { code: "AB12-CD34", room: "ห้องนอน" }, owner.idToken);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.result.deviceId, DEV);
    assert.equal(await readUnit(owner.idToken), 200);
    assert.equal((await db("GET", `devices/${DEV}/telemetry/node1/latest`, undefined, unverified.idToken)).status, 401);
  });

  let lineToken;
  await step("a LINE session on the owner's account works while linked, and stops after unlink", async () => {
    await link(uid, owner.idToken, "U1", "K7Q2M9XR");
    lineToken = await lineSession("U1");
    assert.equal(await readUnit(lineToken), 200);
    await webhook("U1", { type: "postback", postback: { data: "unlink=yes" } });
    for (let t = 0; t < 5000 && (await db("GET", "lineLinks/U1")).body; t += 200) await sleep(200);
    assert.equal(await readUnit(lineToken), 401);
    assert.equal((await db("PATCH", `devices/${DEV}/config`, { pm_alert: 40 }, lineToken)).status, 401);
    assert.equal((await call("leaveDevice", { deviceId: DEV, action: "leave" }, lineToken)).status, 401);
    assert.equal(await readUnit(owner.idToken), 200, "the owner's email session is untouched");
  });

  await step("relinking the account to another LINE user shuts out the first LINE user's session", async () => {
    await link(uid, owner.idToken, "U1", "H2J3K4LM");
    const first = await lineSession("U1");
    assert.equal(await readUnit(first), 200);
    await link(uid, owner.idToken, "U2", "W2X3Y4ZA");
    assert.equal(await readUnit(first), 401);
    assert.equal(await readUnit(await lineSession("U2")), 200);
    assert.equal(await readUnit(owner.idToken), 200);
  });

  await step("background LINE refresh requires a matching link and cannot recreate it", async () => {
    const sub = "URefresh";
    const refreshUid = "line:" + sub;
    await lineSession(sub);
    const refresh = (uid) => post(FN + "lineLogin", { idToken: "good-" + sub, refreshUid: uid });
    assert.equal((await refresh(refreshUid)).status, 200);
    assert.equal((await refresh(uid)).status, 403);
    await db("PATCH", "", { ["lineLinks/" + sub]: null, ["users/" + refreshUid + "/line"]: null });
    assert.equal((await refresh(refreshUid)).status, 403);
    assert.equal((await db("GET", "lineLinks/" + sub)).body, null);
    assert.equal((await db("GET", "users/" + refreshUid + "/line")).body, null);
  });

  await step("the owner still leaves through the callable", async () => {
    const r = await call("leaveDevice", { deviceId: DEV, action: "leave" }, owner.idToken);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await readUnit(owner.idToken), 401);
  });

  console.log("ALL PASSED");
} catch (e) {
  console.error("FAILED:", e);
  process.exitCode = 1;
} finally {
  fake.close();
}
