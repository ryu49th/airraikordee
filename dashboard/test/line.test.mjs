import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
const { C, flexStatus, flexAlert, parsePostback, snoozed, withQuickReplies, extractAnswer, verifySignature, parseCommand, formatStatus, formatCause, formatAlert, isFresh, fanConfig, pmBand, ADVICE_TH } =
  createRequire(import.meta.url)("../functions/line.js");
import { ALERT_TITLES, LINK_ALPHABET, newLinkCode, pmBand as webBand, STALE_S } from "../public/js/logic.js";
const { codeFresh, finishReason } = createRequire(import.meta.url)("../functions/line.js");

test("signature: valid, wrong secret, missing", () => {
  const body = '{"events":[]}', sec = "s3cret";
  const sig = crypto.createHmac("sha256", sec).update(body).digest("base64");
  assert.equal(verifySignature(body, sig, sec), true);
  assert.equal(verifySignature(body, sig, "other"), false);
  assert.equal(verifySignature(body, undefined, sec), false);
  assert.equal(verifySignature(body, "abc", sec), false);
});

test("parseCommand: link code", () => {
  assert.deepEqual(parseCommand("เชื่อม K7Q2M9XR"), { cmd: "link", arg: "K7Q2M9XR" });
  assert.deepEqual(parseCommand("link k7q2-m9xr"), { cmd: "link", arg: "K7Q2M9XR" });
  assert.deepEqual(parseCommand("เชื่อมK7Q2M9XR"), { cmd: "link", arg: "K7Q2M9XR" });
  assert.equal(parseCommand("เชื่อม ../x").cmd, "bad_code");
  assert.equal(parseCommand("เชื่อม K7Q2M9X0").cmd, "bad_code");
  assert.equal(parseCommand("สมัคร").cmd, "signup");
});

test("parseCommand: the dashboard's codes are accepted", () => {
  for (let i = 0; i < 200; i++) {
    const code = newLinkCode();
    assert.equal(code.length, 8);
    assert.deepEqual(parseCommand("เชื่อม " + code), { cmd: "link", arg: code });
  }
  assert.ok(!/[01OI]/.test(LINK_ALPHABET));
});

test("parseCommand: the rest", () => {
  assert.deepEqual(parseCommand("  ข้อมูล "), { cmd: "status" });
  assert.equal(parseCommand("ช่วยเหลือ").cmd, "help");
  assert.equal(parseCommand("ยกเลิก").cmd, "unlink");
  assert.equal(parseCommand("แดชบอร์ด").cmd, "dashboard");
  assert.equal(parseCommand("ทำไมฝุ่นสูง?").cmd, "cause");
  assert.deepEqual(parseCommand("พัดลม 60"), { cmd: "fan", arg: 60 });
  assert.deepEqual(parseCommand("พัดลม0%"), { cmd: "fan", arg: 0 });
  assert.deepEqual(parseCommand("พัดลม 100"), { cmd: "fan", arg: 100 });
  for (const [word, pct] of [["เงียบ", 20], ["เบา", 30], ["กลาง", 60], ["แรง", 100], ["แรงสุด", 100]]) {
    assert.deepEqual(parseCommand("พัดลม" + word), { cmd: "fan", arg: pct });
  }
  assert.deepEqual(parseCommand("พัดลม ออโต้"), { cmd: "fan", arg: "auto" });
  assert.equal(parseCommand("พัดลม 101").cmd, "bad_fan");
  assert.equal(parseCommand("พัดลมดังจังเลย").cmd, "ask");
  assert.deepEqual(parseCommand("ห้องฝุ่นเยอะไหม"), { cmd: "ask", arg: "ห้องฝุ่นเยอะไหม" });
  assert.equal(parseCommand("x".repeat(500)).arg.length, 300);
  assert.equal(parseCommand(undefined).cmd, "help");
});

test("fan command writes the dashboard's config fields", () => {
  assert.deepEqual(fanConfig(60, "u1", 1000.7), { updated_ts: 1000, updated_by: "u1", fan_mode: "manual", manual_fan_pct: 60 });
  assert.deepEqual(fanConfig("auto", "u1", 1000), { updated_ts: 1000, updated_by: "u1", fan_mode: "auto", manual_fan_pct: null });
});

test("pm bands", () => { assert.equal(pmBand(4), "ดีมาก"); assert.equal(pmBand(80), "มีผลต่อสุขภาพ"); });

test("formatStatus: online, offline, empty", () => {
  const snap = { n1: { ts: 1000, pm25_corrected: 21.4, fan_pct: 25 }, env: { temp_c: 28.7, rh: 68 }, state: { mode: "aim_person" }, n2: { mode: "CHARGING", est_percent: 62 } };
  const t = formatStatus(snap, 1010);
  assert.match(t, /PM2\.5 21 .*ดี/); assert.match(t, /28\.7 °C/); assert.match(t, /หันไปทางคน/); assert.match(t, /ที่ชาร์จ กำลังชาร์จ แบต 62%/);
  assert.match(formatStatus(snap, 2000), /ออฟไลน์/);
  assert.match(formatStatus({}, 5), /ยังไม่มีข้อมูล/);
});

test("formatCause", () => {
  const t = formatCause({ ts: 1000, cause: "cooking", confidence: 0.74, advice_th: "เปิดพัดลมดูดควัน" }, 1010);
  assert.match(t, /ทำอาหาร มั่นใจ 74%\nเปิดพัดลมดูดควัน/);
  assert.match(formatCause(null, 5), /ยังไม่มี/);
});

test("every alert type has Thai advice", () => {
  for (const type of Object.keys(ALERT_TITLES)) assert.ok(ADVICE_TH[type], type);
  assert.match(formatAlert({ type: "pm_high", level: "warn", title: "PM2.5 สูง", text: "PM2.5 60" }), /^เตือน: PM2\.5 สูง\nPM2\.5 60\nควรทำ: /);
  assert.equal(formatAlert({ level: "info", title: "x", text: "" }), "x");
});

test("old alerts are not pushed", () => {
  assert.equal(isFresh({ ts: 1000 }, 1000 + 899), true);
  assert.equal(isFresh({ ts: 1000 }, 1000 + 901), false);
});

test("llm answer", () => {
  assert.equal(extractAnswer({ candidates: [{ content: { parts: [{ text: " ไม่เยอะ " }] } }] }), "ไม่เยอะ");
  assert.equal(extractAnswer({}), null);
  assert.equal(extractAnswer({ candidates: [{ content: { parts: [{ text: "ก".repeat(2000) }] } }] }).length, 900);
});

test("sensor with no PM2.5 says so, never 0 and a good band", () => {
  const t = formatStatus({ n1: { ts: 1000, fan_pct: 25 } }, 1010);
  assert.match(t, /ยังอ่านค่าฝุ่นไม่ได้/);
  assert.doesNotMatch(t, /PM2\.5 0|ดีมาก/);
  assert.match(formatStatus({ n1: { ts: 1000, pm25: null, pm25_corrected: null } }, 1010), /ยังอ่านค่าฝุ่นไม่ได้/);
  assert.match(formatStatus({ n1: { ts: 1000, pm25_corrected: null, pm25: 30 } }, 1010), /PM2\.5 30 .*ปานกลาง/);
});

test("PM bands: bot and dashboard agree on every edge", () => {
  for (const v of [0, 14.9, 15, 15.1, 25, 25.1, 37.5, 37.6, 75, 75.1, 300]) assert.equal(pmBand(v), webBand(v).label, String(v));
  assert.equal(pmBand(15), "ดีมาก");
});

test("link code lifetime: 10 minutes, and a code without a time is refused", () => {
  assert.equal(codeFresh(1000, 1000 + 600, 600), true);
  assert.equal(codeFresh(1000, 1000 + 601, 600), false);
  assert.equal(codeFresh(undefined, 1000, 600), false);
  assert.equal(codeFresh("1000", 1000, 600), false);
  assert.equal(codeFresh(1000 + 30, 1000, 600), true);
  assert.equal(codeFresh(1000 + 3600, 1000, 600), false);
});

test("empty AI answer: no text, and the reason is readable for the log", () => {
  const cut = { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] };
  assert.equal(extractAnswer(cut), null);
  assert.equal(finishReason(cut), "MAX_TOKENS");
  assert.equal(extractAnswer({ candidates: [{ content: { parts: [{ text: "  " }] } }] }), null);
  assert.equal(finishReason({}), undefined);
});

test("the web and bot use the same stale limit, and the bot really uses it", () => {
  const bot = createRequire(import.meta.url)("../functions/line.js");
  assert.equal(bot.STALE_S, STALE_S);
  const snap = { n1: { ts: 1000, pm25: 20 } };
  assert.match(formatStatus(snap, 1000 + STALE_S), /PM2\.5 20/);
  assert.match(formatStatus(snap, 1000 + STALE_S + 1), /ออฟไลน์/);
});

test("LINE and Gemini base URLs: overrides only inside the emulator", () => {
  const { apiBase } = createRequire(import.meta.url)("../functions/line.js");
  const env = { LINE_API_BASE: "http://evil.example" };
  assert.equal(apiBase(env, "LINE_API_BASE", "https://api.line.me"), "https://api.line.me");
  assert.equal(apiBase({ ...env, FUNCTIONS_EMULATOR: "false" }, "LINE_API_BASE", "https://api.line.me"), "https://api.line.me");
  assert.equal(apiBase({ ...env, FUNCTIONS_EMULATOR: "true" }, "LINE_API_BASE", "https://api.line.me"), "http://evil.example");
  assert.equal(apiBase({ FUNCTIONS_EMULATOR: "true" }, "LINE_API_BASE", "https://api.line.me"), "https://api.line.me");
});

test("lineLogin CORS: exactly the project's hosting origins, never a wildcard", () => {
  const { LOGIN_ORIGINS } = createRequire(import.meta.url)("../functions/line.js");
  assert.deepEqual(LOGIN_ORIGINS, ["https://airraikordee.web.app", "https://airraikordee.firebaseapp.com"]);
  assert.ok(LOGIN_ORIGINS.every((o) => /^https:\/\/[a-z0-9.-]+$/.test(o)));
});

test("dedupe day key comes from the event time; old days are found by range", () => {
  const { eventDay, oldDays, dayKey } = createRequire(import.meta.url)("../functions/line.js");
  const t = Date.UTC(2026, 10, 29, 23, 59, 0);
  assert.equal(eventDay({ timestamp: t }, 0), "2026-11-29");
  assert.equal(eventDay({ timestamp: t }, (t + 120000) / 1000), "2026-11-29");
  assert.equal(eventDay({}, t / 1000), "2026-11-29");
  const now = Date.UTC(2026, 11, 3, 1, 0, 0) / 1000;
  assert.deepEqual(oldDays(["2020-01-01", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"], now), ["2020-01-01", "2026-11-30", "2026-12-01"]);
  assert.equal(dayKey(now - 86400), "2026-12-02");
});

test("rich menu cells: ask prompt and the menu definitions (4 cells before, 3 after)", async () => {
  assert.deepEqual(parseCommand("ถามผู้ช่วย"), { cmd: "ask_prompt" });
  assert.deepEqual(parseCommand("ช่วยเหลือ"), { cmd: "help" });
  assert.ok(createRequire(import.meta.url)("../functions/line.js").ASK_PROMPT.includes("ห้องฝุ่นเยอะไหม"));
  process.env.LINE_CHANNEL_TOKEN = "x"; process.env.LIFF_ID = "123-abc";
  const { MENUS } = await import("../line/richmenu.mjs");
  assert.deepEqual(MENUS.before.size, { width: 2500, height: 1686 });
  assert.deepEqual(MENUS.before.areas.map((a) => [a.bounds.x, a.bounds.y]), [[0, 0], [1250, 0], [0, 843], [1250, 843]]);
  assert.deepEqual(MENUS.after.size, { width: 2500, height: 843 });
  assert.deepEqual(MENUS.after.areas.map((a) => [a.bounds.x, a.bounds.width]), [[0, 833], [833, 834], [1667, 833]]);
  for (const m of Object.values(MENUS)) {
    const [open, ask, help] = m.areas.slice(-3).map((a) => a.action);
    assert.equal(open.uri, "https://liff.line.me/123-abc");
    assert.equal(ask.text, "ถามผู้ช่วย");
    assert.equal(help.text, "ช่วยเหลือ");
  }
  assert.equal(MENUS.before.areas.length, 4);
  assert.equal(MENUS.after.areas.length, 3);
  assert.equal(MENUS.before.areas[0].action.label, "ลงทะเบียนพัดลม");
});

const APP = "https://liff.line.me/123-abc";
test("flexStatus: colour bar by band, big number, falls back to text when offline or no PM2.5", () => {
  const now = 1_800_000_000;
  const f = flexStatus({ n1: { ts: now - 5, pm25: 17.4, fan_pct: 40 }, env: { temp_c: 29.4, rh: 62 }, state: { mode: "aim_person" }, n2: null }, now, APP);
  assert.equal(f.type, "flex");
  assert.equal(f.contents.header.backgroundColor, "#9bd96b");
  assert.equal(f.contents.body.contents[1].contents[0].text, "17");
  assert.equal(f.contents.footer.contents[0].action.uri, APP);
  assert.deepEqual(f.contents.footer.contents[1].action, { type: "message", label: "อัตโนมัติ", text: "พัดลมอัตโนมัติ" });
  assert.ok(f.altText.includes("ดี"));
  assert.equal(flexStatus({ n1: { ts: now - 500, pm25: 17 } }, now, APP), null);
  assert.equal(flexStatus({ n1: { ts: now - 5 } }, now, APP), null);
});
test("flexAlert: critical alerts have no snooze button, others do; postback parsing", () => {
  const warn = flexAlert({ type: "pm_high", level: "warn", title: "PM2.5 สูง", text: "62" }, APP);
  const crit = flexAlert({ type: "node_offline", level: "crit", title: "ออฟไลน์", text: "x" }, APP);
  assert.equal(warn.contents.footer.contents.length, 2);
  assert.deepEqual(warn.contents.footer.contents[1].action, { type: "postback", label: "เงียบ 1 ชม.", data: "mute=3600", displayText: "เงียบ 1 ชม." });
  assert.equal(crit.contents.footer.contents.length, 1);
  assert.equal(crit.contents.header.backgroundColor, "#ef6a5b");
  assert.deepEqual(parsePostback("mute=3600"), { cmd: "mute", seconds: 3600 });
  assert.equal(parsePostback("mute=999999"), null);
  assert.equal(parsePostback("x"), null);
});
test("snoozed and quick replies", () => {
  assert.equal(snoozed(2000, 1000), true); assert.equal(snoozed(900, 1000), false); assert.equal(snoozed(undefined, 1000), false);
  const q = withQuickReplies("ตอบ");
  assert.deepEqual(q.quickReply.items.map((i) => i.action.label), ["ข้อมูล", "สาเหตุ", "อัตโนมัติ", "วิธีใช้"]);
  assert.deepEqual(q.quickReply.items.map((i) => i.action.text), ["ข้อมูล", "สาเหตุ", "พัดลมอัตโนมัติ", "วิธีใช้"]);
});

test("fan quick replies show the preset labels and send the matching commands", () => {
  const actions = withQuickReplies("ตอบ", C.FAN_QUICK).quickReply.items.map((i) => i.action);
  assert.deepEqual(actions.map(({ label }) => label), ["เบา", "อัตโนมัติ", "แรงสุด"]);
  assert.deepEqual(actions.map(({ text }) => parseCommand(text)), [
    { cmd: "fan", arg: 30 },
    { cmd: "fan", arg: "auto" },
    { cmd: "fan", arg: 100 },
  ]);
});

test("LINE sign-in account and the welcome card", () => {
  const { lineAccount, flexWelcome } = createRequire(import.meta.url)("../functions/line.js");
  const sub = "U0123456789abcdef0123456789abcdef";
  assert.deepEqual(lineAccount(sub), { uid: "line:" + sub, email: sub.toLowerCase() + "@line.airraikordee.example" });
  assert.doesNotMatch(lineAccount(sub).email, /^device-/);
  assert.doesNotMatch(lineAccount(sub).uid, /[.#$\[\]\/]/);
  const w = flexWelcome("https://liff.line.me/1-a/register");
  assert.equal(w.contents.footer.contents[0].action.uri, "https://liff.line.me/1-a/register");
  assert.equal(w.contents.body.contents.length, 4);
});
