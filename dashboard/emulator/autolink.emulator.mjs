// Automatic LINE link, end to end. Run: npm run autolink   (needs Java 21)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { SECRET, FAKE_PORT } from "./fake-env.mjs";
const EMU_PASS = ["emulator", "only", "pw"].join("-");

const NS = "demo-ab";
const DB = "http://127.0.0.1:9000";
const AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:";
const FN = "http://127.0.0.1:5001/demo-ab/asia-southeast1/";
const DEV = "airraikordee-01";

const replies = [], pushes = [], prompts = [], llmCalls = [], loadings = [];
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const send = (status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url === "/v2/bot/message/reply") { replies.push(JSON.parse(body)); return send(200, {}); }
    if (req.url === "/v2/bot/message/push") { pushes.push(JSON.parse(body)); return send(200, {}); }
    if (req.url === "/v2/bot/chat/loading/start") { loadings.push(JSON.parse(body)); return send(200, {}); }
    if (req.url === "/oauth2/v2.1/verify") {
      const m = (new URLSearchParams(body).get("id_token") || "").match(/^good-(.+)$/);
      return m ? send(200, { sub: m[1] }) : send(400, { error: "invalid" });
    }
    if (req.url.includes(":generateContent")) {
      const sent = JSON.parse(body);
      prompts.push(sent.contents[0].parts[0].text);
      llmCalls.push({ url: req.url, config: sent.generationConfig });
      if (prompts.at(-1).includes("ตอบช้า")) { await new Promise((r) => setTimeout(r, 9500)); return send(200, { candidates: [{ content: { parts: [{ text: "สายไปแล้ว" }] } }] }); }
      if (prompts.at(-1).includes("ตอบว่าง")) return send(200, { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] });
      return send(200, { candidates: [{ content: { parts: [{ text: "ตอนนี้ฝุ่นไม่เยอะ" }] } }] });
    }
    send(404, {});
  });
});

const json = async (url, opts = {}) => {
  const r = await fetch(url, opts);
  const text = await r.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* plain text */ }
  return { status: r.status, body };
};
// database REST: token "owner" = admin (bypasses rules), otherwise a user's ID token
const db = (method, path, value, token = "owner") => {
  const url = `${DB}/${path}.json?ns=${NS}` + (token === "owner" ? "" : "&auth=" + token);
  return json(url, { method, headers: token === "owner" ? { Authorization: "Bearer owner" } : {}, body: value === undefined ? undefined : JSON.stringify(value) });
};
const account = async (email) => {
  const r = await json(AUTH + "signUp?key=fake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: EMU_PASS, returnSecureToken: true }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};

async function webhook(text, userId = "U1", { type = "user", secret = SECRET, kind = "message", eventId, redelivery = false, msgType = "text" } = {}) {
  const ev = { type: kind, replyToken: "rt", source: { type, userId }, message: msgType === "text" ? { type: "text", text } : { type: msgType } };
  if (eventId) Object.assign(ev, { webhookEventId: eventId, deliveryContext: { isRedelivery: redelivery } });
  const body = JSON.stringify({ events: [ev] });
  const before = replies.length;
  const r = await fetch(FN + "lineWebhook", { method: "POST", body, headers: { "Content-Type": "application/json", "x-line-signature": crypto.createHmac("sha256", secret).update(body).digest("base64") } });
  return { status: r.status, text: replies.slice(before).map((x) => x.messages[0].text).join("\n") };
}
const login = (idToken) => json(FN + "lineLogin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitPush(n, ms = 15000) {
  for (let t = 0; t < ms && pushes.length < n; t += 200) await sleep(200);
  return pushes.length;
}
const step = async (name, fn) => { await fn(); console.log("ok -", name); };

await new Promise((r) => fake.listen(FAKE_PORT, "127.0.0.1", r));
try {
  const now = Math.floor(Date.now() / 1000);
  const rules = await readFile(new URL("../database.rules.json", import.meta.url), "utf8");
  assert.equal((await json(`${DB}/.settings/rules.json?ns=${NS}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: rules })).status, 200);
  await db("PUT", "", null);

  const device = await account(`device-${DEV}@devices.airraikordee.example`);

  const SUB = "U0123456789abcdef0123456789abcdef";
  const raw = async (userId, ev) => {
    const payload = JSON.stringify({ events: [{ replyToken: "rt", source: { type: "user", userId }, ...ev }] });
    const before = replies.length;
    const r = await fetch(FN + "lineWebhook", { method: "POST", body: payload, headers: { "Content-Type": "application/json", "x-line-signature": crypto.createHmac("sha256", SECRET).update(payload).digest("base64") } });
    return { status: r.status, messages: replies.slice(before).flatMap((x) => x.messages) };
  };
  const say = (text) => raw(SUB, { type: "message", message: { type: "text", text } });
  let token = "", uid = "";

  await step("adding the bot answers with the welcome card and a register button", async () => {
    const r = await raw(SUB, { type: "follow" });
    assert.equal(r.status, 200);
    assert.equal(r.messages[0].type, "flex");
    assert.match(r.messages[0].contents.footer.contents[0].action.uri, /^https:\/\/liff\.line\.me\/.+\/register$/);
    assert.match((await say("ข้อมูล")).messages[0].type, /flex/);
  });

  await step("an unsigned or wrongly signed webhook is refused", async () => {
    const r = await fetch(FN + "lineWebhook", { method: "POST", body: "{}", headers: { "Content-Type": "application/json", "x-line-signature": "x" } });
    assert.equal(r.status, 401);
  });

  await step("first LINE sign-in creates the account and the link, no typed code", async () => {
    assert.equal((await login("bad")).status, 401);
    const r = await login("good-" + SUB);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.deviceId, null);
    const s = await json(AUTH + "signInWithCustomToken?key=fake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: r.body.token, returnSecureToken: true }) });
    assert.equal(s.status, 200);
    token = s.body.idToken;
    uid = "line:" + SUB;
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    assert.equal(claims.user_id, uid);
    assert.match(claims.email, /@line\.airraikordee\.example$/);
    assert.equal((await db("GET", "lineLinks/" + SUB)).body.uid, uid);
    assert.equal((await login("good-" + SUB)).status, 200);
  });

  await step("the account claims a unit with the code, in the app's order, under the real rules", async () => {
    await db("PUT", "claims/AB12-CD34", { deviceId: DEV, used: false });
    assert.equal((await db("GET", "claims/AB12-CD34", undefined, token)).status, 200);
    assert.equal((await db("PUT", `users/${uid}/devices/${DEV}`, { code: "AB12-CD34" }, token)).status, 200);
    assert.equal((await db("PUT", "claims/AB12-CD34/used", true, token)).status, 200);
    assert.equal((await db("PUT", `devices/${DEV}/telemetry/node1/latest`, { ts: now, pm25_corrected: 21.4, fan_pct: 25 }, device.idToken)).status, 200);
    assert.equal((await db("GET", `devices/${DEV}/telemetry/node1/latest`, undefined, token)).status, 200);
    assert.equal((await login("good-" + SUB)).body.deviceId, DEV);
  });

  await step("the bot now knows the user: status card, fan command, alert push, with nothing typed to link", async () => {
    const st = await say("ข้อมูล");
    assert.equal(st.messages[0].type, "flex");
    assert.match(JSON.stringify(st.messages[0]), /"21"/);
    await say("พัดลม 60");
    assert.equal((await db("GET", `devices/${DEV}/config/manual_fan_pct`)).body, 60);
    const before = pushes.length;
    await db("PUT", `devices/${DEV}/alerts/1000000000000001`, { ts: now, type: "pm_high", level: "warn", title: "PM2.5 สูง", text: "PM2.5 58 µg/m³ เกิน 35" }, device.idToken);
    for (let t = 0; t < 15000 && pushes.length === before; t += 200) await sleep(200);
    assert.equal(pushes.length, before + 1);
    assert.equal(pushes.at(-1).to, SUB);
    assert.equal(pushes.at(-1).messages[0].type, "flex");
  });

  console.log("ALL PASSED");
} catch (e) {
  console.error("FAILED:", e);
  process.exitCode = 1;
} finally {
  fake.close();
}
