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
const RICHMENU_AFTER = defineString("RICHMENU_AFTER", { default: "none" });
const menuAfter = () => { const v = RICHMENU_AFTER.value(); return v && v !== "none" ? v : null; };   // "none" = not set yet (a deploy needs some value)   // id printed by richmenu.mjs: the menu for users who have a device
const LOGIN_CHANNEL_ID = defineString("LINE_LOGIN_CHANNEL_ID");
const LLM_MODEL = defineString("LLM_MODEL", { default: "gemini-2.5-flash" });          // pinned: an alias like "-latest" can change mid-semester
const AI_PER_DAY = 15;                                                  // per LINE user, keeps the free quota
const AI_TIMEOUT_MS = 8000;                                             // LINE expects a fast webhook answer
const LINK_CODE_TTL_S = 10 * 60;                                        // a dashboard link code works for 10 minutes
// overridden only inside the local emulator test, which stands in for LINE and Gemini; never in production
const LINE_API = () => line.apiBase(process.env, "LINE_API_BASE", "https://api.line.me");
const LLM_API = () => line.apiBase(process.env, "LLM_API_BASE", "https://generativelanguage.googleapis.com");

const db = () => getDatabase();
const val = async (path) => (await db().ref(path).get()).val();
const nowS = () => Math.floor(Date.now() / 1000);
const devicesOf = async (uid) => Object.keys((await val("users/" + uid + "/devices")) || {}).sort();

async function lineApi(path, body) {
  try {
    const r = await fetch(LINE_API() + "/v2/bot/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN.value() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("line api", path, r.status);
    return r.ok;
  } catch (e) {
    console.error("line api", path, e.message);   // network error or timeout: the caller goes on
    return false;
  }
}
const showLoading = (chatId) => lineApi("chat/loading/start", { chatId, loadingSeconds: 10 });
const asMessages = (x) => (typeof x === "string" ? [{ type: "text", text: x }] : Array.isArray(x) ? x : [x]);
const reply = (replyToken, m) => lineApi("message/reply", { replyToken, messages: asMessages(m) });
const push = (to, m) => lineApi("message/push", { to, messages: asMessages(m) });

async function link(lineUserId, code) {
  const bad = "รหัสนี้ใช้ไม่ได้ สร้างรหัสใหม่ในแดชบอร์ด (ตั้งค่า > LINE) แล้วลองอีกครั้ง";
  const found = (await db().ref("users").orderByChild("linkcode").equalTo(code).get()).val();
  const uids = Object.keys(found || {});
  if (uids.length !== 1) return bad;
  const uid = uids[0];
  const madeAt = await val("users/" + uid + "/linkcode_ts");
  if (!line.codeFresh(madeAt, nowS(), LINK_CODE_TTL_S)) {
    return "รหัสนี้หมดอายุแล้ว (ใช้ได้ 10 นาที) สร้างรหัสใหม่ในแดชบอร์ด (ตั้งค่า > LINE)";
  }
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
  up["users/" + uid + "/linkcode_ts"] = null;
  const devices = await devicesOf(uid);
  // switch alerts on for a new link, but do not undo an owner who turned them off (the switch belongs to the unit)
  for (const id of devices) {
    if (!(await val("devices/" + id + "/config/notify/line"))) up["devices/" + id + "/config/notify/line"] = { enabled: true, set_ts: ts };
  }
  try {
    await db().ref().update(up);
  } catch (e) {
    console.error("link failed", e.message);
    await db().ref().update({ ["users/" + uid + "/linkcode"]: code, ["users/" + uid + "/linkcode_ts"]: ts }).catch(() => {});   // give the code back
    return "เชื่อมไม่สำเร็จ ลองส่งรหัสเดิมอีกครั้ง";
  }
  if (old && old.userId !== lineUserId) await push(old.userId, "บัญชีนี้ถูกเชื่อมกับ LINE อื่นแล้ว แจ้งเตือนจะไม่ส่งมาที่แชตนี้อีก ถ้าไม่ใช่คุณ ให้เปลี่ยนรหัสผ่านและเชื่อมใหม่");
  if (devices.length && menuAfter()) await lineApi("user/" + lineUserId + "/richmenu/" + menuAfter(), {});
  return devices.length
    ? "เชื่อมเรียบร้อย จะส่งแจ้งเตือนมาที่แชตนี้\nพิมพ์ \"ข้อมูล\" เพื่อดูค่าฝุ่นตอนนี้"
    : "เชื่อมเรียบร้อย บัญชีนี้ยังไม่มีเครื่อง เพิ่มเครื่องในแดชบอร์ดด้วยรหัสบนสติกเกอร์";
}

async function status(deviceId) {
  const g = (p) => val("devices/" + deviceId + "/" + p);
  const [n1, n2, env, state] = await Promise.all([g("telemetry/node1/latest"), g("telemetry/node2/latest"), g("env/latest"), g("state")]);
  const snap = { n1, n2, env, state };
  return line.flexStatus(snap, Date.now() / 1000, "https://liff.line.me/" + LIFF_ID.value()) || line.formatStatus(snap, Date.now() / 1000);   // Flex card, or text when offline / no PM2.5
}

async function ask(lineUserId, deviceId, question) {
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);   // Bangkok date
  // one node per user holding only today's count, so old days do not pile up
  const used = await db().ref("aiUse/" + lineUserId).transaction((cur) => ({ [day]: ((cur && cur[day]) || 0) + 1 }));
  if (used.snapshot.val()[day] > AI_PER_DAY) return "วันนี้ถามครบ " + AI_PER_DAY + " ข้อแล้ว พิมพ์ \"ข้อมูล\" เพื่อดูค่าล่าสุดได้เลย";
  const fallback = "ตอนนี้ AI ตอบไม่ได้ ลองพิมพ์ \"ข้อมูล\" แทน";
  const [snapshot, cause] = await Promise.all([status(deviceId), val("devices/" + deviceId + "/cause/latest")]);
  const context = (typeof snapshot === "string" ? snapshot : snapshot.altText) + "\n" + line.formatCause(cause, Date.now() / 1000);
  showLoading(lineUserId);   // not awaited: the answer must not wait for it (lineApi never throws)
  try {
    const r = await fetch(LLM_API() + "/v1beta/models/" + LLM_MODEL.value() + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY.value() },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: line.buildPrompt(question, context) }] }], generationConfig: { maxOutputTokens: 1024, temperature: 0.3, thinkingConfig: { thinkingBudget: 0 } } }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    if (!r.ok) { console.error("llm", r.status); return fallback; }
    const body = await r.json();
    const text = line.extractAnswer(body);
    if (!text) console.error("llm empty answer", line.finishReason(body));
    return text || "ไม่แน่ใจ ลองพิมพ์ \"ข้อมูล\" เพื่อดูค่าล่าสุด";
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
  if (c.cmd === "ask_prompt") return line.ASK_PROMPT;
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

async function dropOldEvents(now) {
  try {
    const keys = Object.keys((await db().ref("lineEvents").orderByKey().endAt(line.dayKey(now - 2 * 86400)).get()).val() || {});
    if (keys.length) await db().ref("lineEvents").update(Object.fromEntries(line.oldDays(keys, now).map((k) => [k, null])));
  } catch (e) { console.error("lineEvents cleanup", e.message); }
}

// LINE may send the same event again (slow answer, redelivery): handle each webhookEventId once
async function firstDelivery(ev) {
  if (!ev.webhookEventId) return true;
  // keyed by the event's own day (a redelivery has the same timestamp, so it cannot cross midnight); yesterday is looked up too
  const now = nowS();
  if (await val("lineEvents/" + line.dayKey(now - 86400) + "/" + ev.webhookEventId)) return false;
  const r = await db().ref("lineEvents/" + line.eventDay(ev, now) + "/" + ev.webhookEventId).transaction((c) => (c ? undefined : now));
  if (r.committed) dropOldEvents(now);
  return r.committed;
}

async function handlePostback(ev) {
  const pb = line.parsePostback(ev.postback && ev.postback.data);
  if (!pb || !(await firstDelivery(ev))) return;
  const linked = await val("lineLinks/" + ev.source.userId);
  const devices = linked ? await devicesOf(linked.uid) : [];
  if (!devices.length) return reply(ev.replyToken, line.HOW_TO_LINK);
  const until = nowS() + pb.seconds;
  await db().ref("devices/" + devices[0] + "/config/notify/line").update({ snooze_until: until });
  const t = new Date((until + 7 * 3600) * 1000).toISOString().slice(11, 16);
  return reply(ev.replyToken, `เงียบการแจ้งเตือนฝุ่น 1 ชั่วโมงแล้ว (ถึง ${t}) พิมพ์ "ข้อมูล" เพื่อดูค่าล่าสุดได้ตลอด`);
}

async function handleEvent(ev) {
  if (ev.type === "follow") return reply(ev.replyToken, "ยินดีต้อนรับสู่ AirRaiKorDee\n" + line.HOW_TO_LINK);
  // one-to-one chats only: in a group, anyone could read the unit or change the fan
  if (ev.source.type !== "user") return;
  if (ev.type === "postback") return handlePostback(ev);
  if (ev.type !== "message") return;
  if (!(await firstDelivery(ev))) return;
  if (ev.message.type !== "text") {
    return reply(ev.replyToken, (await val("lineLinks/" + ev.source.userId)) ? line.HELP : line.HOW_TO_LINK);
  }
  let text;
  try {
    const cmd = line.parseCommand(ev.message.text);
    text = await answer(ev.source.userId, cmd);
    if (cmd.cmd === "ask" && typeof text === "string") text = line.withQuickReplies(text);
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
  if (a.level !== "crit" && line.snoozed(await val("devices/" + deviceId + "/config/notify/line/snooze_until"), nowS())) return;
  // reads every link: fine for a handful of users; add a device -> users index if that grows
  const links = Object.entries((await val("lineLinks")) || {});
  await Promise.all(links.map(async ([lineUserId, { uid }]) => {
    if (await val("users/" + uid + "/devices/" + deviceId)) await push(lineUserId, line.flexAlert(a, "https://liff.line.me/" + LIFF_ID.value()));
  }));
});

exports.lineLogin = onRequest({ cors: line.LOGIN_ORIGINS, region: REGION, maxInstances: 5 }, async (req, res) => {
  try {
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
  } catch (e) {
    console.error("lineLogin", e.message);
    res.status(502).send("sign-in unavailable");
  }
});
