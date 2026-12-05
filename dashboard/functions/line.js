const crypto = require("crypto");

const C = require("./copy");
const { PM_BANDS, MODE: MODE_TH, CHARGE: CHARGE_TH, CAUSE: CAUSE_TH, T } = C;
// one-time code made by the dashboard (users/{uid}/linkcode): 8 characters without 0/O/1/I
const LINK_RE = /^[2-9A-HJ-NP-Z]{8}$/;
const ALERT_MAX_AGE_S = 15 * 60;
const LOGIN_ORIGINS = ["https://airraikordee.web.app", "https://airraikordee.firebaseapp.com"];
const STALE_S = 90;   // same limit as the dashboard (public/js/logic.js); a test keeps the two equal

function verifySignature(rawBody, signature, channelSecret) {
  if (!signature || !channelSecret) return false;
  const want = crypto.createHmac("sha256", channelSecret).update(rawBody).digest();
  let got;
  try { got = Buffer.from(signature, "base64"); } catch { return false; }
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// NFKC would split Thai sara am (ำ) in two, so only full-width ASCII and Thai digits are converted by hand
function shownCommand(x) {
  const t = String(x || "").trim(), m = t.match(/^(?:[^"“”]*->\s*)?["“”]([^"“”]+)["“”]$/);
  return m ? m[1] : t;
}
const thaiDigits = (x) => x.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\u3000/g, " ").replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50));
function normalise(text) {
  return thaiDigits(String(text || "")).replace(/\s+/g, " ").trim()
    .replace(/(?:\s*(?:ครับ|ค่ะ|คะ|นะครับ|นะคะ|นะ|หน่อย|ด้วย|จ้า|จ้ะ))+$/u, "").trim();
}
const FAN_WORDS = { แรงสุด: 100, แรง: 100, กลาง: 60, เบา: 30, เงียบ: 20 };

const POLITE_START = /^(?:(?:ช่วย|ขอ|รบกวน)\s*)+/;
const POLITE_END = /(?:\s*(?:ได้ไหม|ได้มั้ย|ได้มั๊ย|ให้|หน่อย|ที|\?))+$/;
const POLITE_MAX = 60;

// a polite sentence around an exact command runs without the model, so it works when the daily AI quota is gone
function parseCommand(text) {
  const exact = exactCommand(text);
  if (exact.cmd !== "ask" || exact.arg.length > POLITE_MAX || !POLITE_START.test(exact.arg)) return exact;
  const core = exact.arg.replace(POLITE_START, "").replace(POLITE_END, "").replace(/(แรง|เบา|เงียบ)\s*ๆ/g, "$1");
  const found = exactCommand(core);
  return ["status", "cause", "fan", "dashboard"].includes(found.cmd) ? found : exact;
}

function exactCommand(text) {
  const raw = thaiDigits(shownCommand(text)).trim();
  const link = raw.match(/^(?:เชื่อม|ผูก|link)\s*(.+)$/i);
  if (link) {
    const code = link[1].replace(/[\s-]/g, "").toUpperCase();
    return LINK_RE.test(code) ? { cmd: "link", arg: code } : { cmd: "bad_code" };
  }
  const t = normalise(shownCommand(text));
  if (/^(?:สมัคร|ลงทะเบียน|register)(?:\s.*)?$/i.test(t)) return { cmd: "signup" };
  if (/^(?:ข้อมูล|สถานะ|ค่าฝุ่น|ดูค่าฝุ่น|status|data)$/i.test(t)) return { cmd: "status" };
  if (/^(?:แอป|เปิดแอป|แดชบอร์ด|เปิดแดชบอร์ด|dashboard|app)$/i.test(t)) return { cmd: "dashboard" };
  if (/^(?:ทำไมฝุ่นสูง|ทำไมฝุ่นเยอะ|สาเหตุ|สาเหตุฝุ่น|why)\s*\??$/i.test(t)) return { cmd: "cause" };
  if (/^(?:เปิด)?(?:พัดลม|fan)\s*(?:อัตโนมัติ|ออโต้|auto|ให้เอง)$/i.test(t)) return { cmd: "fan", arg: "auto" };
  const fan = t.match(/^(?:เปิด)?(?:พัดลม|fan)\s*(\d{1,3})\s*(?:%|เปอร์เซ็นต์)?$/i);
  if (fan) return Number(fan[1]) <= 100 ? { cmd: "fan", arg: Number(fan[1]) } : { cmd: "bad_fan" };
  const word = t.match(/^(?:เปิด)?(?:พัดลม|fan)\s*(แรงสุด|แรง|กลาง|เบา|เงียบ)$/i);
  if (word) return { cmd: "fan", arg: FAN_WORDS[word[1]] };
  if (/^(?:เลิกเชื่อม|ยกเลิกการเชื่อม|ยกเลิก|เลิกใช้|unlink)$/i.test(t)) return { cmd: "unlink" };
  if (/^(?:ถามผู้ช่วย|ถาม)$/i.test(t)) return { cmd: "ask_prompt" };
  if (/^(?:วิธีใช้|ช่วยเหลือ|help|เมนู|\?)$/i.test(t) || !t) return { cmd: "help" };
  return { cmd: "ask", arg: t.slice(0, 300) };
}

function formatCause(cause, now) {
  if (!cause || !cause.cause) return T.noCause;
  const lines = ["สาเหตุฝุ่นล่าสุด: " + (CAUSE_TH[cause.cause] || cause.cause)];
  if (typeof cause.confidence === "number") lines[0] += ` มั่นใจ ${Math.round(cause.confidence * 100)}%`;
  if (cause.advice_th) lines.push(cause.advice_th);
  if (typeof cause.ts === "number") lines.push("วิเคราะห์เมื่อ " + ago(cause.ts, now));
  return lines.join("\n");
}

function fanConfig(arg, uid, now) {
  const base = { updated_ts: Math.floor(now), updated_by: uid };
  return arg === "auto" ? { ...base, fan_mode: "auto", manual_fan_pct: null } : { ...base, fan_mode: "manual", manual_fan_pct: arg };
}

function extractAnswer(resp) {
  const t = resp && resp.candidates && resp.candidates[0] && resp.candidates[0].content && resp.candidates[0].content.parts;
  const text = t && t.map((x) => x.text || "").join("").trim();
  return text ? text.slice(0, 900) : null;
}

// same edges as the dashboard (public/js/logic.js): 15 is still "ดีมาก"; a test keeps the two equal
function pmBand(pm) { return PM_BANDS.find(([max]) => pm <= max)[1]; }

function codeFresh(madeAt, now, ttl) { return typeof madeAt === "number" && now - madeAt >= -60 && now - madeAt <= ttl; }

// the LINE and Gemini base URLs may be replaced only inside the local emulator test, never in production
function apiBase(env, name, fallback) { return env.FUNCTIONS_EMULATOR === "true" && env[name] ? env[name] : fallback; }

// LINE sends the same `timestamp` again on a redelivery, so the day key comes from the event, not from the handling time
const dayKey = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
function eventDay(ev, now) { return dayKey(typeof ev.timestamp === "number" ? ev.timestamp / 1000 : now); }
function oldDays(keys, now, keepDays = 2) { const cut = dayKey(now - keepDays * 86400); return keys.filter((k) => k <= cut); }

function finishReason(resp) { return resp && resp.candidates && resp.candidates[0] && resp.candidates[0].finishReason; }

function ago(ts, now) {
  const s = Math.max(0, Math.round(now - ts));
  if (s < 90) return T.justNow;
  if (s < 5400) return T.minAgo(Math.round(s / 60));
  return T.hourAgo(Math.round(s / 3600));
}

function formatStatus(snap, now) {
  const n1 = snap.n1;
  if (!n1 || typeof n1.ts !== "number") return T.noData;
  if (now - n1.ts > STALE_S) return T.offline(ago(n1.ts, now));
  const pm = typeof n1.pm25_corrected === "number" ? n1.pm25_corrected : n1.pm25;
  // a faulty sensor sends a record without PM2.5: say so, never "0 = very good"
  const lines = [typeof pm === "number" ? `PM2.5 ${Math.round(pm)} µg/m³ ${pmBand(pm)}` : T.noPm];
  const env = snap.env;
  if (env && env.temp_c != null && env.rh != null) lines.push(`อุณหภูมิ ${env.temp_c.toFixed(1)} °C ความชื้น ${Math.round(env.rh)}%`);
  if (n1.fan_pct != null) lines.push(`พัดลม ${n1.fan_pct}%` + (snap.state && MODE_TH[snap.state.mode] ? ` ${MODE_TH[snap.state.mode]}` : ""));
  const n2 = snap.n2;
  if (n2 && n2.mode) lines.push(`ที่ชาร์จ ${CHARGE_TH[n2.mode] || n2.mode}` + (n2.est_percent != null ? ` แบต ${n2.est_percent}%` : ""));
  lines.push(T.updated(ago(n1.ts, now)));
  return lines.join("\n");
}

const { LEVEL_TAG, ADVICE: ADVICE_TH } = C;
function formatAlert(a) {
  const advice = ADVICE_TH[a.type];
  const shown = C.PLAIN[a.type] || a;
  return [`${LEVEL_TAG[a.level] || ""}${shown.title}`, shown.text, advice && T.adviceLabel + advice].filter(Boolean).join("\n");
}
// old records uploaded after an outage are history, not news (and each push costs message quota)
function isFresh(a, now) { return typeof a.ts !== "number" || now - a.ts <= ALERT_MAX_AGE_S; }

const { HELP, HOW_TO_LINK, ASK_PROMPT } = C;

const BAND_COLORS = ["#5fd4a0", "#9bd96b", "#e8d36a", "#f0a04b", "#ef6a5b"];
const bandIndex = (pm) => PM_BANDS.findIndex(([max]) => pm <= max);
const SNOOZE_S = 3600;

function flexStatus(snap, now, appUri, room = "ห้องนั่งเล่น") {
  const n1 = snap.n1;
  if (!n1 || typeof n1.ts !== "number" || now - n1.ts > STALE_S) return null;
  const pm = typeof n1.pm25_corrected === "number" ? n1.pm25_corrected : n1.pm25;
  if (typeof pm !== "number") return null;
  const row = (a, b) => ({ type: "box", layout: "baseline", contents: [
    { type: "text", text: a, size: "sm", color: "#4a5563", flex: 2 }, { type: "text", text: b, size: "sm", wrap: true, flex: 3 }] });
  const rows = [];
  const env = snap.env;
  if (env && env.temp_c != null && env.rh != null) rows.push(row("อุณหภูมิ", `${env.temp_c.toFixed(1)} °C ความชื้น ${Math.round(env.rh)}%`));
  if (n1.fan_pct != null) rows.push(row("พัดลม", `${n1.fan_pct}%` + (snap.state && MODE_TH[snap.state.mode] ? ` ${MODE_TH[snap.state.mode]}` : "")));
  const n2 = snap.n2;
  if (n2 && n2.mode) rows.push(row("ที่ชาร์จ", (CHARGE_TH[n2.mode] || n2.mode) + (n2.est_percent != null ? ` แบต ${n2.est_percent}%` : "")));
  const word = pmBand(pm);
  return { type: "flex", altText: `${room} PM2.5 ${Math.round(pm)} ${word}`, contents: {
    type: "bubble", size: "kilo",
    header: { type: "box", layout: "vertical", backgroundColor: BAND_COLORS[bandIndex(pm)], paddingAll: "4px", contents: [] },
    body: { type: "box", layout: "vertical", spacing: "sm", contents: [
      { type: "text", text: room, size: "sm", color: "#4a5563" },
      { type: "box", layout: "baseline", contents: [{ type: "text", text: String(Math.round(pm)), size: "xxl", weight: "bold" }, { type: "text", text: "µg/m³", size: "sm", color: "#4a5563" }] },
      { type: "text", text: word, weight: "bold", size: "lg" }, ...rows,
      { type: "text", text: T.updated(ago(n1.ts, now)), size: "xs", color: "#6b7787" }] },
    footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
      { type: "button", style: "primary", action: { type: "uri", label: C.BTN.openApp, uri: appUri } },
      { type: "button", style: "secondary", action: { type: "message", label: C.BTN.fanAuto, text: "พัดลมอัตโนมัติ" } }] } } };
}

const ICON_BASE = "https://airraikordee.web.app/line/";
const hhmm = (ts) => new Date((ts + 7 * 3600) * 1000).toISOString().slice(11, 16);

function pmOf(a) { const m = String(a.text || "").match(/PM2\.5\s+(\d+(?:\.\d+)?)/); return m ? Math.round(Number(m[1])) : null; }

const pmBandOf = (n) => (n == null ? C.ALERT.pm[1] : C.ALERT.pm.find((b) => n <= b.max));
const alertLevel = (a) => (a.type === "pm_high" ? pmBandOf(pmOf(a)).level : a.level);

function alertParts(a, opts = {}) {
  const A = C.ALERT, room = opts.room || A.room, now = opts.now || Date.now() / 1000;
  const advice = ADVICE_TH[a.type];
  const level = alertLevel(a);
  const shown = C.PLAIN[a.type] || a;
  let head = shown.title, reason = shown.text || "", action = advice || "";
  if (a.type === "pm_high") {
    const n = pmOf(a), band = pmBandOf(n);
    head = n == null ? `${room} ฝุ่นสูง` : `${room} ฝุ่นสูง ${n}`; action = band.action;
    const c = opts.cause;
    if (c && typeof c.ts === "number" && now - c.ts < 1800 && A.reasonCause[c.cause]) reason = A.reasonCause[c.cause];
    else if (n != null) reason = `PM2.5 ${n} µg/m³ อยู่ในระดับ${band.word}`;
  } else if (a.type === "node_offline") { head = A.offlineHead(room); }
  else if (a.type === "pm_recovered") { head = `${room} ${head}`; }
  else if (a.type === "filter_clogged") { head = A.filterHead; }
  return { level, head, reason, action, time: A.at(hhmm(typeof a.ts === "number" ? a.ts : now)) };
}

function alertBubble(level, head, reason, action, time, appUri, snooze) {
  const A = C.ALERT, color = A.color[level] || A.color.warn;
  const footer = [{ type: "button", style: "primary", action: { type: "uri", label: C.BTN.openApp, uri: appUri } }];
  if (snooze) footer.push({ type: "button", style: "secondary", action: { type: "postback", label: C.BTN.mute, data: "mute=" + SNOOZE_S, displayText: C.BTN.mute } });
  return { type: "flex", altText: A.alt(A.label[level], head, action).slice(0, 400), contents: {
    type: "bubble", size: "kilo",
    header: { type: "box", layout: "horizontal", backgroundColor: color, paddingAll: "10px", spacing: "sm", contents: [
      { type: "image", url: ICON_BASE + "lvl-" + A.iconFile[level] + ".png", size: "20px", aspectMode: "fit", flex: 0 },
      { type: "text", text: A.label[level], weight: "bold", size: "sm", color: "#10202c", gravity: "center" }] },
    body: { type: "box", layout: "vertical", spacing: "sm", contents: [
      { type: "text", text: head, weight: "bold", size: "lg", wrap: true },
      ...(reason ? [{ type: "text", text: reason, wrap: true, size: "sm", color: "#4a5563" }] : []),
      ...(action ? [{ type: "text", text: action, wrap: true, size: "sm", weight: "bold" }] : []),
      { type: "text", text: time, size: "xs", color: "#6b7787" }] },
    footer: { type: "box", layout: "vertical", spacing: "sm", contents: footer } } };
}

function flexAlert(a, appUri, opts = {}) {
  const p = alertParts(a, opts);
  const message = alertBubble(p.level, p.head, p.reason, p.action, p.time, appUri, p.level !== "crit");
  if (typeof opts.photoUrl === "string" && opts.photoUrl.startsWith("https://")) {
    message.contents.hero = { type: "image", url: opts.photoUrl, size: "full", aspectRatio: "4:3", aspectMode: "cover" };
  }
  return message;
}

function flexRecovered(n, appUri, opts = {}) {
  const A = C.ALERT, room = opts.room || A.room, now = opts.now || Date.now() / 1000;
  return alertBubble("ok", A.recoveredHead(room, n), A.recoveredReason, A.recoveredAction, A.at(hhmm(now)), appUri, false);
}

function parsePostback(data) {
  const d = String(data || "");
  if (d === "mute=" + SNOOZE_S) return { cmd: "mute", seconds: SNOOZE_S };
  if (d === "unlink=yes" || d === "unlink=no") return { cmd: "unlink", yes: d === "unlink=yes" };
  return null;
}
function confirmUnlink() {
  return { type: "template", altText: T.unlinkAsk, template: { type: "confirm", text: T.unlinkAsk,
    actions: [{ type: "postback", label: C.BTN.yes, data: "unlink=yes", displayText: C.BTN.yes }, { type: "postback", label: C.BTN.no, data: "unlink=no", displayText: C.BTN.no }] } };
}
const snoozed = (untilTs, now) => typeof untilTs === "number" && untilTs > now;

function withQuickReplies(text, labels = C.MENU_QUICK) {
  return { type: "text", text, quickReply: { items: labels.map((t) => ({ type: "action", action: { type: "message", label: t, text: t } })) } };
}

// the account behind a LINE user who signed in through LIFF: stable uid, and an email because the database rules read auth.token.email
const lineAccount = (sub) => ({ uid: "line:" + sub, email: sub.toLowerCase() + "@line.airraikordee.example" });

function flexWelcome(registerUri) {
  const step = (n, text) => ({ type: "box", layout: "baseline", spacing: "sm", contents: [
    { type: "text", text: String(n), size: "sm", weight: "bold", color: "#0f6f64", flex: 0 }, { type: "text", text, size: "sm", wrap: true, flex: 1 }] });
  return { type: "flex", altText: C.WELCOME_CARD.alt, contents: { type: "bubble", size: "kilo",
    header: { type: "box", layout: "vertical", backgroundColor: "#5fd4a0", paddingAll: "4px", contents: [] },
    body: { type: "box", layout: "vertical", spacing: "md", contents: [
      { type: "text", text: C.WELCOME_CARD.title, weight: "bold", size: "lg", wrap: true },
      ...C.WELCOME_CARD.steps.map((t, i) => step(i + 1, t))] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: "#0f6f64", action: { type: "uri", label: C.WELCOME_CARD.button, uri: registerUri } }] } } };
}

module.exports = { ago, lineAccount, flexWelcome, flexRecovered, alertParts, pmOf, confirmUnlink, normalise, C, flexStatus, flexAlert, alertLevel, parsePostback, snoozed, withQuickReplies, SNOOZE_S, extractAnswer, verifySignature, parseCommand, formatStatus, formatCause, formatAlert, isFresh, fanConfig, pmBand, codeFresh, finishReason, apiBase, eventDay, oldDays, dayKey, STALE_S, LOGIN_ORIGINS, HELP, ASK_PROMPT, HOW_TO_LINK, ADVICE_TH, LINK_RE };
