// Run: cd dashboard/functions && npm ci && cd ../emulator && npm install && npm test   (needs Java 21)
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
      prompts.push(sent.contents[0].parts.map((p) => p.text).join("\n"));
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

  const owner = await account(`owner-${now}@example.com`);
  const device = await account(`device-${DEV}@devices.airraikordee.example`).catch(async () => {
    const r = await json(AUTH + "signInWithPassword?key=fake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `device-${DEV}@devices.airraikordee.example`, password: EMU_PASS, returnSecureToken: true }) });
    return r.body;
  });
  const uid = owner.localId;

  await step("owner claims the unit and the device writes data (real rules)", async () => {
    await db("PUT", "claims/AB12-CD34", { deviceId: DEV, used: false });
    assert.equal((await db("PUT", `users/${uid}/devices/${DEV}`, { code: "AB12-CD34" }, owner.idToken)).status, 200);
    assert.equal((await db("PATCH", "claims/AB12-CD34", { used: true }, owner.idToken)).status, 200);
    const t = device.idToken;
    assert.equal((await db("PUT", `devices/${DEV}/telemetry/node1/latest`, { ts: now, pm25_corrected: 21.4, fan_pct: 25 }, t)).status, 200);
    assert.equal((await db("PUT", `devices/${DEV}/cause/latest`, { ts: now, cause: "cooking", confidence: 0.74, source: "rules", advice_th: "เปิดพัดลมดูดควัน" }, t)).status, 200);
  });

  await step("a wrong signature is refused; groups are ignored", async () => {
    assert.equal((await webhook("ข้อมูล", "U1", { secret: "wrong" })).status, 401);
    assert.equal((await webhook("ข้อมูล", "U1", { type: "group" })).text, "");
  });

  await step("before linking, every command explains how to link", async () => {
    for (const t of ["ข้อมูล", "พัดลม 100", "ห้องฝุ่นเยอะไหม"]) assert.match((await webhook(t)).text, /เชื่อมบัญชีก่อน/);
    assert.equal((await db("GET", `devices/${DEV}/config`)).body, null);
  });

  await step("the dashboard code links once", async () => {
    assert.equal((await db("PUT", `users/${uid}/linkcode_ts`, now, owner.idToken)).status, 200);
    assert.equal((await db("PUT", `users/${uid}/linkcode`, "K7Q2M9XR", owner.idToken)).status, 200);
    assert.match((await webhook("เชื่อม ZZZZZZZZ")).text, /ใช้ไม่ได้/);
    assert.match((await webhook("เชื่อม k7q2-m9xr")).text, /เชื่อมเรียบร้อย/);
    assert.equal((await db("GET", `users/${uid}/linkcode`)).body, null);
    assert.equal((await db("GET", "lineLinks/U1")).body.uid, uid);
    assert.equal((await db("GET", `devices/${DEV}/config/notify/line`)).body.enabled, true);
    assert.match((await webhook("เชื่อม K7Q2M9XR", "U2")).text, /ใช้ไม่ได้/);
  });

  await step("clients cannot read or write the link records", async () => {
    const mine = await db("GET", `users/${uid}/line`, undefined, owner.idToken);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.userId, "U1");
    const other = await account("someone-else@example.com");
    assert.equal((await db("GET", `users/${uid}/line`, undefined, other.idToken)).status, 401);
    for (const p of ["lineLinks/U1", `users/${uid}/line`]) {
      if (p.startsWith("lineLinks")) assert.equal((await db("GET", p, undefined, owner.idToken)).status, 401, p);
      assert.equal((await db("PUT", p, { uid: "x" }, owner.idToken)).status, 401, p);
    }
  });

  await step("status, cause, fan and AI answers", async () => {
    assert.match((await webhook("ข้อมูล")).text, /PM2\.5 21/);
    assert.match((await webhook("สาเหตุ")).text, /ทำอาหาร/);
    assert.match((await webhook("พัดลม 60")).text, /60%/);
    let c = (await db("GET", `devices/${DEV}/config`, undefined, owner.idToken)).body;
    assert.deepEqual([c.fan_mode, c.manual_fan_pct, c.updated_by], ["manual", 60, uid]);
    await webhook("พัดลม ออโต้");
    c = (await db("GET", `devices/${DEV}/config`)).body;
    assert.deepEqual([c.fan_mode, c.manual_fan_pct], ["auto", undefined]);
    assert.equal((await webhook("ห้องฝุ่นเยอะไหม")).text, "ตอนนี้ฝุ่นไม่เยอะ");
    assert.match(prompts.at(-1), /PM2\.5 ในห้อง: 21[\s\S]*ทำอาหาร[\s\S]*ห้องฝุ่นเยอะไหม/);
    assert.match((await webhook("แดชบอร์ด")).text, /liff\.line\.me\/1234567890-test/);
  });

  await step("AI call: pinned model, no thinking budget, loading indicator, empty answer handled", async () => {
    const call = llmCalls.at(-1);
    assert.match(call.url, /models\/gemini-2\.5-flash:generateContent/);
    assert.equal(call.config.thinkingConfig.thinkingLevel, "minimal");
    assert.ok(loadings.length >= 1 && loadings[0].chatId === "U1");
    assert.match((await webhook("ตอบว่าง ทดสอบ")).text, /ไม่แน่ใจ/);
  });

  await step("a redelivered event is answered once", async () => {
    const first = await webhook("ข้อมูล", "U1", { eventId: "EV-1" });
    const again = await webhook("ข้อมูล", "U1", { eventId: "EV-1", redelivery: true });
    assert.match(first.text, /PM2\.5/);
    assert.equal(again.status, 200);
    assert.equal(again.text, "");
  });

  await step("dedupe follows the event's own day, and every old day is cleaned up", async () => {
    const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
    const t = Math.floor(Date.now() / 1000);
    await db("PUT", "lineEvents/2020-01-01/old1", 1);
    await db("PUT", `lineEvents/${day(t - 3 * 86400)}/old2`, 1);
    await db("PUT", `lineEvents/${day(t - 86400)}/EV-Y`, t - 86400 + 60);
    const again = await webhook("ข้อมูล", "U1", { eventId: "EV-Y", redelivery: true });
    assert.equal(again.text, "");
    const ev2 = { eventId: "EV-2" };
    assert.match((await webhook("ข้อมูล", "U1", ev2)).text, /PM2\.5/);
    await sleep(1500);
    assert.equal((await db("GET", "lineEvents/2020-01-01")).body, null);
    assert.equal((await db("GET", `lineEvents/${day(t - 3 * 86400)}`)).body, null);
    assert.ok((await db("GET", `lineEvents/${day(t)}/EV-2`)).body, "today's key is kept");
  });

  await step("the client cannot write a bad link code", async () => {
    assert.equal((await db("PUT", `users/${uid}/linkcode`, "short", owner.idToken)).status, 401);
    assert.equal((await db("PUT", `users/${uid}/linkcode`, "0O1IABCD", owner.idToken)).status, 401);
    const t = Math.floor(Date.now() / 1000);
    assert.equal((await db("PUT", `users/${uid}/linkcode_ts`, t + 3600, owner.idToken)).status, 401);
    assert.equal((await db("PUT", `users/${uid}/linkcode_ts`, t + 30, owner.idToken)).status, 200);
    assert.equal((await db("PUT", `users/${uid}/linkcode_ts`, "yesterday", owner.idToken)).status, 401);
  });

  const alert = (key, extra) => db("PUT", `devices/${DEV}/alerts/${key}`, { ts: Math.floor(Date.now() / 1000), type: "pm_high", level: "warn", title: "PM2.5 สูง", text: "PM2.5 68 µg/m³ เกิน 10 นาที", ...extra }, device.idToken);

  await step("a new alert from the device reaches the linked chat once", async () => {
    assert.equal((await alert("1000000000000001")).status, 200);
    assert.equal(await waitPush(1), 1);
    assert.equal(pushes[0].to, "U1");
    assert.match(pushes[0].messages[0].text, /\[เตือน\] PM2\.5 สูง\nPM2\.5 68[\s\S]*ควรทำ:/);
    await alert("1000000000000001");
    await alert("1000000000000002", { ts: now - 3600 });
    await sleep(4000);
    assert.equal(pushes.length, 1);
  });

  await step("the owner can switch LINE alerts off", async () => {
    assert.equal((await db("PATCH", `devices/${DEV}/config/notify/line`, { enabled: false, set_ts: now }, owner.idToken)).status, 200);
    await alert("1000000000000003");
    await sleep(4000);
    assert.equal(pushes.length, 1);
    await db("PATCH", `devices/${DEV}/config/notify/line`, { enabled: true }, owner.idToken);
  });

  await step("LIFF sign-in returns a token for the owner's own account", async () => {
    assert.equal((await login("bad")).status, 401);
    assert.equal((await login("good-U9")).status, 403);
    const r = await login("good-U1");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.deviceId, DEV);
    const s = await json(AUTH + "signInWithCustomToken?key=fake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: r.body.token, returnSecureToken: true }) });
    assert.equal(s.status, 200);
    assert.equal((await db("GET", `devices/${DEV}/telemetry/node1/latest`, undefined, s.body.idToken)).status, 200);
  });

  await step("unlink stops alerts and sign-in", async () => {
    assert.match((await webhook("ยกเลิก")).text, /เลิกเชื่อมแล้ว/);
    assert.equal((await db("GET", "lineLinks/U1")).body, null);
    await alert("1000000000000004");
    await sleep(4000);
    assert.equal(pushes.length, 1);
    assert.equal((await login("good-U1")).status, 403);
  });

  await step("a slow AI answer times out after 8 s and the bot still answers", async () => {
    await db("PUT", `users/${uid}/linkcode_ts`, Math.floor(Date.now() / 1000), owner.idToken);
    await db("PUT", `users/${uid}/linkcode`, "H2J3K4LM", owner.idToken);
    assert.match((await webhook("เชื่อม H2J3K4LM")).text, /เชื่อมเรียบร้อย/);
    const t0 = Date.now();
    const r = await webhook("ตอบช้า ทดสอบ");
    assert.match(r.text, /ตอบช้ากว่าปกติ/);
    assert.ok(Date.now() - t0 < 9400, "answered before the fake model woke up");
  });

  await step("stickers: unlinked users get the how-to-link text, once per event", async () => {
    assert.match((await webhook("", "U9", { msgType: "sticker", eventId: "EV-S1" })).text, /เชื่อมบัญชีก่อน/);
    assert.equal((await webhook("", "U9", { msgType: "sticker", eventId: "EV-S1", redelivery: true })).text, "");
    assert.match((await webhook("", "U1", { msgType: "sticker" })).text, /พิมพ์:/);
  });

  await step("lineLogin answers the dashboard origin", async () => {
    const ask = (origin) => fetch(FN + "lineLogin", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ idToken: "bad" }) });
    assert.equal((await ask("https://airraikordee.web.app")).headers.get("access-control-allow-origin"), "https://airraikordee.web.app");
  });

  await step("an old code is refused, and a new link tells the old LINE account", async () => {
    await db("PUT", `users/${uid}/linkcode_ts`, now - 700, owner.idToken);
    await db("PUT", `users/${uid}/linkcode`, "M3N4P5QR", owner.idToken);
    assert.match((await webhook("เชื่อม M3N4P5QR", "U3")).text, /หมดอายุ/);
    assert.equal((await db("GET", `users/${uid}/linkcode`)).body, "M3N4P5QR");   // left in place: only users/(uid)/line says "linked"
    assert.equal((await db("GET", `users/${uid}/line`)).body.userId, "U1");
    assert.equal((await db("GET", "lineLinks/U3")).body, null);
    for (const [code, who] of [["W2X3Y4ZA", "U1"], ["B5C6D7EF", "U2"]]) {
      await db("PUT", `users/${uid}/linkcode_ts`, Math.floor(Date.now() / 1000), owner.idToken);
      await db("PUT", `users/${uid}/linkcode`, code, owner.idToken);
      assert.match((await webhook("เชื่อม " + code, who)).text, /เชื่อมเรียบร้อย/);
    }
    assert.match(pushes.at(-1).messages[0].text, /เชื่อมกับ LINE อื่น/);
    assert.equal(pushes.at(-1).to, "U1");
    assert.equal((await db("GET", "lineLinks/U1")).body, null);
    await db("PATCH", `devices/${DEV}/config/notify/line`, { enabled: false }, owner.idToken);
    await db("PUT", `users/${uid}/linkcode_ts`, Math.floor(Date.now() / 1000), owner.idToken);
    await db("PUT", `users/${uid}/linkcode`, "G8H9JKLM", owner.idToken);
    await webhook("เชื่อม G8H9JKLM", "U2");
    assert.equal((await db("GET", `devices/${DEV}/config/notify/line/enabled`)).body, false);
  });

  console.log("ALL PASSED");
} catch (e) {
  console.error("FAILED:", e);
  process.exitCode = 1;
} finally {
  fake.close();
}
