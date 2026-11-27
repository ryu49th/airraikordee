// Secrets: LINE_CHANNEL_SECRET, LINE_CHANNEL_TOKEN, GEMINI_API_KEY (firebase functions:secrets:set).
const { onRequest } = require("firebase-functions/v2/https");
const { onValueCreated } = require("firebase-functions/v2/database");
const { defineSecret, defineString } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");
const { getAuth } = require("firebase-admin/auth");
const line = require("./line");

initializeApp();
const REGION = "asia-southeast1";   // same region as the database
// a database trigger must be in the database's region; the local emulator database counts as us-central1
const DB_REGION = process.env.FUNCTIONS_EMULATOR ? "us-central1" : REGION;
const SECRET = defineSecret("LINE_CHANNEL_SECRET");
const TOKEN = defineSecret("LINE_CHANNEL_TOKEN");
const GEMINI_KEY = defineSecret("GEMINI_API_KEY");
const LIFF_ID = defineString("LIFF_ID");
const LOGIN_CHANNEL_ID = defineString("LINE_LOGIN_CHANNEL_ID");
const LLM_MODEL = defineString("LLM_MODEL", { default: "gemini-flash-latest" });
const AI_PER_DAY = 15;                                                  // per LINE user, keeps the free quota
// overridden only by the local emulator test, which stands in for LINE and Gemini
const LINE_API = () => process.env.LINE_API_BASE || "https://api.line.me";
const LLM_API = () => process.env.LLM_API_BASE || "https://generativelanguage.googleapis.com";

const db = () => getDatabase();
const val = async (path) => (await db().ref(path).get()).val();
const nowS = () => Math.floor(Date.now() / 1000);
const devicesOf = async (uid) => Object.keys((await val("users/" + uid + "/devices")) || {}).sort();

async function lineApi(path, body) {
  const r = await fetch(LINE_API() + "/v2/bot/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN.value() },
    body: JSON.stringify(body),
  });
  if (!r.ok) console.error("line api", path, r.status);
  return r.ok;
}
const reply = (replyToken, text) => lineApi("message/reply", { replyToken, messages: [{ type: "text", text }] });
const push = (to, text) => lineApi("message/push", { to, messages: [{ type: "text", text }] });

async function link(lineUserId, code) {
  const bad = "รหัสนี้ใช้ไม่ได้ สร้างรหัสใหม่ในแดชบอร์ด (ตั้งค่า > LINE) แล้วลองอีกครั้ง";
  const found = (await db().ref("users").orderByChild("linkcode").equalTo(code).get()).val();
  const uids = Object.keys(found || {});
  if (uids.length !== 1) return bad;
  const uid = uids[0];
  let used = false;
  const res = await db().ref("users/" + uid + "/linkcode").transaction((c) => {
    used = c === code;
    if (c === null || used) return null;   // null on the first local run: the server value is checked on retry
  });
  if (!res.committed || !used) return bad;

  const [before, old] = await Promise.all([val("lineLinks/" + lineUserId), val("users/" + uid + "/line")]);
  const ts = nowS();
  const up = { ["lineLinks/" + lineUserId]: { uid, ts }, ["users/" + uid + "/line"]: { userId: lineUserId, ts } };
  if (before && before.uid !== uid) up["users/" + before.uid + "/line"] = null;
  if (old && old.userId !== lineUserId) up["lineLinks/" + old.userId] = null;
  const devices = await devicesOf(uid);
  for (const id of devices) up["devices/" + id + "/config/notify/line"] = { enabled: true, set_ts: ts };
  await db().ref().update(up);
  return devices.length
    ? "เชื่อมเรียบร้อย จะส่งแจ้งเตือนมาที่แชตนี้\nพิมพ์ \"ข้อมูล\" เพื่อดูค่าฝุ่นตอนนี้"
    : "เชื่อมเรียบร้อย บัญชีนี้ยังไม่มีเครื่อง เพิ่มเครื่องในแดชบอร์ดด้วยรหัสบนสติกเกอร์";
}

async function status(deviceId) {
  const g = (p) => val("devices/" + deviceId + "/" + p);
  const [n1, n2, env, state] = await Promise.all([g("telemetry/node1/latest"), g("telemetry/node2/latest"), g("env/latest"), g("state")]);
  return line.formatStatus({ n1, n2, env, state }, Date.now() / 1000);
}

async function ask(lineUserId, deviceId, question) {
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);   // Bangkok date
  const used = await db().ref("aiUse/" + lineUserId + "/" + day).transaction((n) => (n || 0) + 1);
  if (used.snapshot.val() > AI_PER_DAY) return "วันนี้ถามครบ " + AI_PER_DAY + " ข้อแล้ว พิมพ์ \"ข้อมูล\" เพื่อดูค่าล่าสุดได้เลย";
  const fallback = "ตอนนี้ AI ตอบไม่ได้ ลองพิมพ์ \"ข้อมูล\" แทน";
  const [snapshot, cause] = await Promise.all([status(deviceId), val("devices/" + deviceId + "/cause/latest")]);
  const context = snapshot + "\n" + line.formatCause(cause, Date.now() / 1000);
  try {
    const r = await fetch(LLM_API() + "/v1beta/models/" + LLM_MODEL.value() + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY.value() },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: line.buildPrompt(question, context) }] }], generationConfig: { maxOutputTokens: 1024, temperature: 0.3 } }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) { console.error("llm", r.status); return fallback; }
    return line.extractAnswer(await r.json()) || "ไม่แน่ใจ ลองพิมพ์ \"ข้อมูล\" เพื่อดูค่าล่าสุด";
  } catch (e) {
    console.error("llm", e.message);
    return fallback;
  }
}

async function unlink(lineUserId, uid) {
  await db().ref().update({ ["lineLinks/" + lineUserId]: null, ["users/" + uid + "/line"]: null });
  return "เลิกเชื่อมแล้ว จะไม่ส่งแจ้งเตือนมาอีก เชื่อมใหม่ได้ด้วยรหัสจากแดชบอร์ด";
}

async function answer(lineUserId, c) {
  if (c.cmd === "link") return link(lineUserId, c.arg);
  if (c.cmd === "bad_code") return "รูปแบบรหัสไม่ถูกต้อง รหัสมี 8 ตัว คัดลอกจากแดชบอร์ด (ตั้งค่า > LINE)";
  if (c.cmd === "dashboard") return "เปิดแดชบอร์ด: https://liff.line.me/" + LIFF_ID.value();
  const linked = await val("lineLinks/" + lineUserId);
  if (!linked) return line.HOW_TO_LINK;
  if (c.cmd === "signup") return "บัญชีนี้เชื่อมแล้ว\n" + line.HELP;
  if (c.cmd === "help") return line.HELP;
  if (c.cmd === "unlink") return unlink(lineUserId, linked.uid);
  if (c.cmd === "bad_fan") return "พัดลมตั้งได้ 0 ถึง 100 เช่น \"พัดลม 60\"";
  const devices = await devicesOf(linked.uid);
  if (!devices.length) return "บัญชีนี้ยังไม่มีเครื่อง เพิ่มเครื่องในแดชบอร์ดก่อน";
  const id = devices[0];   // one unit per account for now
  if (c.cmd === "status") return status(id);
  if (c.cmd === "cause") return line.formatCause(await val("devices/" + id + "/cause/latest"), Date.now() / 1000);
  if (c.cmd === "fan") {
    await db().ref("devices/" + id + "/config").update(line.fanConfig(c.arg, linked.uid, Date.now() / 1000));
    return c.arg === "auto" ? "ตั้งพัดลมเป็นอัตโนมัติแล้ว" : `ตั้งพัดลม ${c.arg}% แล้ว พิมพ์ "พัดลม ออโต้" เพื่อกลับไปอัตโนมัติ`;
  }
  return ask(lineUserId, id, c.arg);
}

async function handleEvent(ev) {
  if (ev.type === "follow") return reply(ev.replyToken, "ยินดีต้อนรับสู่ AirRaiKorDee\n" + line.HOW_TO_LINK);
  // one-to-one chats only: in a group, anyone could read the unit or change the fan
  if (ev.type !== "message" || ev.message.type !== "text" || ev.source.type !== "user") return;
  let text;
  try {
    text = await answer(ev.source.userId, line.parseCommand(ev.message.text));
  } catch (e) {
    console.error("event failed", e.message);
    text = "ระบบมีปัญหา ลองใหม่อีกครั้ง";
  }
  return reply(ev.replyToken, text);
}

exports.lineWebhook = onRequest({ secrets: [SECRET, TOKEN, GEMINI_KEY], region: REGION, maxInstances: 5 }, async (req, res) => {
  if (req.method !== "POST" || !line.verifySignature(req.rawBody, req.get("x-line-signature"), SECRET.value())) return void res.status(401).send("bad signature");
  try { await Promise.all((req.body.events || []).map(handleEvent)); } catch (e) { console.error("reply failed", e.message); }
  res.status(200).send("ok");
});

exports.lineAlert = onValueCreated({ ref: "/devices/{deviceId}/alerts/{key}", secrets: [TOKEN], region: DB_REGION }, async (event) => {
  const a = event.data.val();
  const { deviceId } = event.params;
  if (!a || typeof a.title !== "string" || !line.isFresh(a, Date.now() / 1000)) return;
  if ((await val("devices/" + deviceId + "/config/notify/line/enabled")) === false) return;
  // reads every link: fine for a handful of users; add a device -> users index if that grows
  const links = Object.entries((await val("lineLinks")) || {});
  await Promise.all(links.map(async ([lineUserId, { uid }]) => {
    if (await val("users/" + uid + "/devices/" + deviceId)) await push(lineUserId, line.formatAlert(a));
  }));
});

exports.lineLogin = onRequest({ cors: true, region: REGION, maxInstances: 5 }, async (req, res) => {
  const idToken = req.method === "POST" && req.body && req.body.idToken;
  if (typeof idToken !== "string") return void res.status(400).send("idToken required");
  const r = await fetch(LINE_API() + "/oauth2/v2.1/verify", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken, client_id: LOGIN_CHANNEL_ID.value() }),
  });
  if (!r.ok) return void res.status(401).send("invalid token");
  const { sub } = await r.json();
  const linked = await val("lineLinks/" + sub);
  if (!linked) return void res.status(403).send("not linked");
  const devices = await devicesOf(linked.uid);
  res.json({ token: await getAuth().createCustomToken(linked.uid), deviceId: devices[0] || null });
});
