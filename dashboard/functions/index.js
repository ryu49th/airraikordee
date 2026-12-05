// Secrets: LINE_CHANNEL_SECRET, LINE_CHANNEL_TOKEN, GEMINI_API_KEY (firebase functions:secrets:set).
const { onCall, onRequest } = require("firebase-functions/v2/https");
const { onValueCreated, onValueDeleted } = require("firebase-functions/v2/database");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const { defineSecret, defineString } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");
const { getAuth } = require("firebase-admin/auth");
const { getStorage } = require("firebase-admin/storage");
const { alertPhotoUrl } = require("./alert-photo");
const { deleteExpiredAlertPhotos } = require("./alert-photo-cleanup");
const line = require("./line");
const { urgentReply } = require("./urgent");
const { createAssistant } = require("./assistant");
const { activeDeviceOf } = require("./devices");
const { createPushBudget } = require("./push-budget");
const { deliverAlert } = require("./alert-delivery");
const accounts = require("./device-accounts");
const admin = require("./admin");
const { cutoffUpdates } = require("./sessions");
const C = require("./copy");
const { applyLineProfile, clearLineProfile } = require("./line-profile");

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
const LLM_MODEL = defineString("LLM_MODEL", { default: "gemini-3.5-flash-lite" });          // pinned: an alias like "-latest" can change mid-semester
const AI_TIMEOUT_MS = 8000;                                             // LINE expects a fast webhook answer
const LINK_CODE_TTL_S = 10 * 60;                                        // a dashboard link code works for 10 minutes
// overridden only inside the local emulator test, which stands in for LINE and Gemini; never in production
const LINE_API = () => line.apiBase(process.env, "LINE_API_BASE", "https://api.line.me");
const LLM_API = () => line.apiBase(process.env, "LLM_API_BASE", "https://generativelanguage.googleapis.com");

const db = () => getDatabase();
const val = async (path) => (await db().ref(path).get()).val();
const lastChild = async (path) => Object.values((await db().ref(path).orderByKey().limitToLast(1).get()).val() || {})[0] ?? null;
const nowS = () => Math.floor(Date.now() / 1000);

async function lineApi(path, body, method = "POST") {
  try {
    const r = await fetch(LINE_API() + "/v2/bot/" + path, {
      method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN.value() },
      body: method === "DELETE" ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("line api", path, r.status);
    return r.ok;
  } catch (e) {
    console.error("line api", path, e.name);
    return false;
  }
}
const showLoading = (chatId) => lineApi("chat/loading/start", { chatId, loadingSeconds: 10 });
const asMessages = (x) => (typeof x === "string" ? [{ type: "text", text: x }] : Array.isArray(x) ? x : [x]);
const reply = (replyToken, m) => lineApi("message/reply", { replyToken, messages: asMessages(m) });
async function lineGet(path) {
  try {
    const r = await fetch(LINE_API() + "/v2/bot/" + path, { headers: { Authorization: "Bearer " + TOKEN.value() }, signal: AbortSignal.timeout(3000) });
    if (r.ok) return await r.json();
    console.error("line api", path, r.status);
  } catch (e) {
    console.error("line api", path, e.message);
  }
  return null;
}
const pushBudget = () => createPushBudget({
  ref: (path) => db().ref(path), lineGet, log: logger, now: nowS,
  send: (to, m) => lineApi("message/push", { to, messages: asMessages(m) }),
});

async function link(lineUserId, code) {
  const bad = C.T.codeBad;
  const found = (await db().ref("users").orderByChild("linkcode").equalTo(code).get()).val();
  const uids = Object.keys(found || {});
  if (uids.length !== 1) return bad;
  const uid = uids[0];
  const madeAt = await val("users/" + uid + "/linkcode_ts");
  if (!line.codeFresh(madeAt, nowS(), LINK_CODE_TTL_S)) {
    return C.T.codeExpired;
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
  Object.assign(up, cutoffUpdates(lineUserId, [before && before.uid !== uid && before.uid, old && old.userId !== lineUserId && uid], ts));
  const id = await activeDeviceOf(uid, val);
  // The switch belongs to the device, so linking must preserve an existing setting.
  if (id && !(await val("devices/" + id + "/config/notify/line"))) {
    up["devices/" + id + "/config/notify/line"] = { enabled: true, set_ts: ts };
  }
  try {
    await db().ref().update(up);
  } catch (e) {
    console.error("link failed", e.message);
    await db().ref().update({ ["users/" + uid + "/linkcode"]: code, ["users/" + uid + "/linkcode_ts"]: ts }).catch(() => {});   // give the code back
    return C.T.linkFailed;
  }
  if (old && old.userId !== lineUserId) await pushBudget().session(false)(old.userId, C.T.linkedElsewhere);
  if (id && menuAfter()) await lineApi("user/" + lineUserId + "/richmenu/" + menuAfter(), {});
  return id
    ? C.T.linkedWithDevice
    : C.T.linkedNoDevice;
}

async function status(deviceId) {
  const g = (p) => val("devices/" + deviceId + "/" + p);
  const [n1, n2, env, state] = await Promise.all([g("telemetry/node1/latest"), g("telemetry/node2/latest"), g("env/latest"), g("state")]);
  const snap = { n1, n2, env, state };
  return line.flexStatus(snap, Date.now() / 1000, "https://liff.line.me/" + LIFF_ID.value()) || line.formatStatus(snap, Date.now() / 1000);
}

const assistant = () => createAssistant({
  ref: (path) => db().ref(path), lastChild, log: console, now: nowS,
  onStart: showLoading,   // start the loading indicator without delaying the reply
  callModel: (body) => fetch(LLM_API() + "/v1beta/models/" + LLM_MODEL.value() + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY.value() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
  }),
});

async function unlink(lineUserId, uid) {
  await db().ref().update({ ["lineLinks/" + lineUserId]: null, ["users/" + uid + "/line"]: null, ...cutoffUpdates(lineUserId, [uid], nowS()) });
  await clearLineProfile(getAuth(), uid).catch((e) => console.error("clear profile", e.message));
  return C.T.unlinked;
}

async function answer(lineUserId, c) {
  if (c.cmd === "link") return link(lineUserId, c.arg);
  if (c.cmd === "bad_code") return C.T.codeFormat;
  if (c.cmd === "dashboard") return C.T.openApp("https://liff.line.me/" + LIFF_ID.value());
  const linked = await val("lineLinks/" + lineUserId);
  if (!linked) return [line.flexWelcome("https://liff.line.me/" + LIFF_ID.value() + "/register"), { type: "text", text: line.HOW_TO_LINK }];   // typed code stays as the fallback
  if (c.cmd === "signup") return C.T.alreadyLinked + "\n\n" + line.HELP;
  if (c.cmd === "help") return line.HELP;
  if (c.cmd === "ask_prompt") return line.ASK_PROMPT;
  if (c.cmd === "unlink") return line.confirmUnlink();
  if (c.cmd === "bad_fan") return C.T.fanRange;
  const id = await activeDeviceOf(linked.uid, val);
  if (!id) return C.T.noDevice;
  if (c.cmd !== "ask") return runOnDevice(lineUserId, linked.uid, id, c);
  const picked = await assistant().ask(lineUserId, linked.uid, id, c.arg);
  if (typeof picked === "string") return picked;
  if (picked.cmd === "dashboard") return answer(lineUserId, picked);
  const done = await runOnDevice(lineUserId, linked.uid, id, picked);
  return picked.cmd === "fan" ? line.withQuickReplies(done, C.FAN_QUICK) : done;
}

async function runOnDevice(lineUserId, uid, id, c) {
  if (c.cmd === "status") { showLoading(lineUserId); return status(id); }
  if (c.cmd === "cause") return line.formatCause(await val("devices/" + id + "/cause/latest"), Date.now() / 1000);
  await db().ref("devices/" + id + "/config").update(line.fanConfig(c.arg, uid, Date.now() / 1000));
  return c.arg === "auto" ? C.T.fanAuto : C.T.fanSet(c.arg);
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
  if (pb.cmd === "unlink") {
    if (!pb.yes) return reply(ev.replyToken, line.withQuickReplies(C.T.unlinkKeep));
    const who = await val("lineLinks/" + ev.source.userId);
    return reply(ev.replyToken, who ? await unlink(ev.source.userId, who.uid) : line.HOW_TO_LINK);
  }
  const linked = await val("lineLinks/" + ev.source.userId);
  const id = linked && await activeDeviceOf(linked.uid, val);
  if (!id) return reply(ev.replyToken, line.HOW_TO_LINK);
  const until = nowS() + pb.seconds;
  await db().ref("devices/" + id + "/config/notify/line").update({ snooze_until: until });
  const t = new Date((until + 7 * 3600) * 1000).toISOString().slice(11, 16);
  return reply(ev.replyToken, line.withQuickReplies(C.T.muted(t)));
}

async function handleEvent(ev) {
  if (ev.type === "follow") return reply(ev.replyToken, line.flexWelcome("https://liff.line.me/" + LIFF_ID.value() + "/register"));
  // one-to-one chats only: in a group, anyone could read the unit or change the fan
  if (ev.source.type !== "user") return;
  if (ev.type === "postback") return handlePostback(ev);
  if (ev.type !== "message") return;
  if (!(await firstDelivery(ev))) return;
  if (ev.message.type !== "text") {
    return reply(ev.replyToken, (await val("lineLinks/" + ev.source.userId)) ? line.HELP : line.HOW_TO_LINK);
  }
  const urgent = urgentReply(ev.message.text);
  if (urgent) return reply(ev.replyToken, line.withQuickReplies(urgent));
  let text;
  try {
    const cmd = line.parseCommand(ev.message.text);
    text = await answer(ev.source.userId, cmd);
    if (typeof text === "string") text = line.withQuickReplies(text, cmd.cmd === "fan" ? C.FAN_QUICK : C.MENU_QUICK);
  } catch (e) {
    console.error("event failed", e.message);
    text = C.T.error;
  }
  return reply(ev.replyToken, text);
}

exports.lineWebhook = onRequest({ secrets: [SECRET, TOKEN, GEMINI_KEY], region: REGION, maxInstances: 5 }, async (req, res) => {
  if (req.method !== "POST" || !line.verifySignature(req.rawBody, req.get("x-line-signature"), SECRET.value())) return void res.status(401).send("bad signature");
  try { await Promise.all((req.body.events || []).map(handleEvent)); } catch (e) { console.error("reply failed", e.message); }
  res.status(200).send("ok");
});

async function alertRoom(deviceId) {
  const read = (path) => val(path).catch(() => null);
  const room = await read(`devices/${deviceId}/meta/room`);
  if (typeof room === "string" && room.trim()) return room.trim();
  const uid = await read(`devices/${deviceId}/owner_uid`);
  if (typeof uid !== "string" || !uid) return;
  const saved = await read(`users/${uid}/devices/${deviceId}/room`);
  return typeof saved === "string" ? saved.trim() : undefined;
}

exports.lineAlert = onValueCreated({ ref: "/devices/{deviceId}/alerts/{key}", secrets: [TOKEN], region: DB_REGION }, async (event) => {
  const a = event.data.val();
  const { deviceId, key } = event.params;
  await deliverAlert({ val, budget: pushBudget(), now: nowS }, deviceId, key, a, async () => {
    const [cause, photoUrl, room] = await Promise.all([
      a.type === "pm_high" ? val("devices/" + deviceId + "/cause/latest") : null,
      alertPhotoUrl(() => getStorage().bucket(), deviceId, a),
      alertRoom(deviceId),
    ]);
    return line.flexAlert(a, "https://liff.line.me/" + LIFF_ID.value(), { cause, photoUrl, room });
  });
});

exports.cleanAlertPhotos = onSchedule({ schedule: "every 60 minutes", region: REGION }, async () => {
  let counts;
  try {
    counts = await deleteExpiredAlertPhotos(getStorage().bucket());
  } catch {
    logger.error("Alert photo cleanup", { deleted: 0, failed: 1 });
    return;
  }
  if (counts.failed) logger.error("Alert photo cleanup", counts);
  else logger.info("Alert photo cleanup", counts);
});

// first sign-in from LINE creates the account and the link in one step; an account linked earlier by code is kept
async function accountFor(sub, name) {
  const linked = await val("lineLinks/" + sub);
  if (linked) return linked.uid;
  const a = line.lineAccount(sub);
  try {
    await getAuth().createUser({ uid: a.uid, email: a.email, displayName: typeof name === "string" ? name.slice(0, 60) : undefined });
  } catch (e) {
    if (e.code !== "auth/uid-already-exists") throw e;
  }
  const ts = nowS();
  const made = await db().ref("lineLinks/" + sub).transaction((c) => c || { uid: a.uid, ts });
  const uid = made.snapshot.val().uid;
  await db().ref("users/" + uid + "/line").set({ userId: sub, ts });
  return uid;
}

async function syncMenu(uid) {
  const link = await val("users/" + uid + "/line");
  if (!link || !link.userId) return;
  const has = Object.keys((await val("users/" + uid + "/devices")) || {}).length > 0;
  if (has && menuAfter()) await lineApi("user/" + link.userId + "/richmenu/" + menuAfter(), {});
  else if (!has) await lineApi("user/" + link.userId + "/richmenu", {}, "DELETE");
}
exports.lineMenuOn = onValueCreated({ ref: "/users/{uid}/devices/{deviceId}", secrets: [TOKEN], region: DB_REGION }, (event) => syncMenu(event.params.uid));
exports.lineMenuOff = onValueDeleted({ ref: "/users/{uid}/devices/{deviceId}", secrets: [TOKEN], region: DB_REGION }, (event) => syncMenu(event.params.uid));

exports.lineLogin = onRequest({ cors: line.LOGIN_ORIGINS, region: REGION, maxInstances: 5 }, async (req, res) => {
  try {
    const idToken = req.method === "POST" && req.body && req.body.idToken;
    if (typeof idToken !== "string") return void res.status(400).send("idToken required");
    const r = await fetch(LINE_API() + "/oauth2/v2.1/verify", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: idToken, client_id: LOGIN_CHANNEL_ID.value() }),
    });
    if (!r.ok) return void res.status(401).send("invalid token");
    const { sub, name, picture } = await r.json();
    if (typeof sub !== "string" || !sub) return void res.status(401).send("invalid token");
    const refreshUid = req.body.refreshUid;
    let uid;
    if (refreshUid === undefined) {
      uid = await accountFor(sub, name);
    } else {
      const link = await val("lineLinks/" + sub);
      if (typeof refreshUid !== "string" || link?.uid !== refreshUid) return void res.status(403).send("account not linked");
      uid = refreshUid;
    }
    await applyLineProfile(getAuth(), uid, { name, picture }).catch((e) => console.error("profile", e.message));
    const deviceId = refreshUid === undefined ? await activeDeviceOf(uid, val) : undefined;
    res.json({ token: await getAuth().createCustomToken(uid, { line_sub: sub }), deviceId });
  } catch (e) {
    console.error("lineLogin", e.message);
    res.status(502).send("sign-in unavailable");
  }
});

exports.claimDevice = onCall({ region: REGION }, (request) => accounts.claimDevice(db().ref(), request));
exports.leaveDevice = onCall({ region: REGION }, (request) => accounts.leaveDevice(db().ref(), request));

exports.adminSnapshot = onCall({ region: REGION }, (request) => admin.snapshot(db().ref(), getAuth(), request));
exports.adminMutate = onCall({ region: REGION, timeoutSeconds: 60 }, (request) => admin.mutate(db().ref(), getAuth(), request));
exports.adminExpireClaims = onSchedule({ region: REGION, schedule: "every 5 minutes" }, () => admin.expireClaims(db().ref()));
