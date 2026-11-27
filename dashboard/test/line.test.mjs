import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
const { buildPrompt, extractAnswer, verifySignature, parseCommand, formatStatus, formatCause, formatAlert, isFresh, fanConfig, pmBand, ADVICE_TH } =
  createRequire(import.meta.url)("../functions/line.js");
import { ALERT_TITLES, LINK_ALPHABET, newLinkCode } from "../public/js/logic.js";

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
  assert.match(t, /PM2\.5 21 .*ดี/); assert.match(t, /28\.7 °C/); assert.match(t, /หันหาคน/); assert.match(t, /กำลังชาร์จ · แบต 62%/);
  assert.match(formatStatus(snap, 2000), /ออฟไลน์/);
  assert.match(formatStatus({}, 5), /ยังไม่มีข้อมูล/);
});

test("formatCause", () => {
  const t = formatCause({ ts: 1000, cause: "cooking", confidence: 0.74, advice_th: "เปิดพัดลมดูดควัน" }, 1010);
  assert.match(t, /ทำอาหาร \(มั่นใจ 74%\)\nเปิดพัดลมดูดควัน/);
  assert.match(formatCause(null, 5), /ยังไม่มี/);
});

test("every alert type has Thai advice", () => {
  for (const type of Object.keys(ALERT_TITLES)) assert.ok(ADVICE_TH[type], type);
  assert.match(formatAlert({ type: "pm_high", level: "warn", title: "PM2.5 สูง", text: "PM2.5 60" }), /^\[เตือน\] PM2\.5 สูง\nPM2\.5 60\nควรทำ: /);
  assert.equal(formatAlert({ level: "info", title: "x", text: "" }), "x");
});

test("old alerts are not pushed", () => {
  assert.equal(isFresh({ ts: 1000 }, 1000 + 899), true);
  assert.equal(isFresh({ ts: 1000 }, 1000 + 901), false);
});

test("llm prompt and answer", () => {
  assert.match(buildPrompt("ฝุ่นเยอะไหม", "PM2.5 21"), /PM2\.5 21[\s\S]*ฝุ่นเยอะไหม/);
  assert.equal(extractAnswer({ candidates: [{ content: { parts: [{ text: " ไม่เยอะ " }] } }] }), "ไม่เยอะ");
  assert.equal(extractAnswer({}), null);
  assert.equal(extractAnswer({ candidates: [{ content: { parts: [{ text: "ก".repeat(2000) }] } }] }).length, 900);
});
