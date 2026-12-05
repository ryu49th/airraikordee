import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { catalogue } = require("../functions/catalogue.js");
const { parseCommand } = require("../functions/line.js");
const C = require("../functions/copy.js");
const all = catalogue();

export const RULES = {
  "no-double-space": ["ไม่มีช่องว่างซ้อน", (x) => /[^\S\n]{2,}/.test(x.text)],
  "no-particles": ["ไม่ใช้ ครับ/ค่ะ/คะ (เสียงกลาง ไม่ระบุเพศ)", (x) => /(ครับ|ค่ะ|คะ|นะครับ|นะคะ)(\s|$)/.test(x.text)],
  "no-parentheses": ["ไม่มีวงเล็บ () หรือ [] ในข้อความถึงผู้ใช้", (x) => /[()\[\]（）]/.test(x.text)],
  "no-or-between-commands": ["ไม่ใช้ \"หรือ\" ต่อสองคำสั่งในบรรทัดเดียว", (x) => /^->.*หรือ/m.test(x.text.split("\n").filter((l) => l.startsWith("->") && / – /.test(l)).map((l) => l.split(" – ")[0]).join("\n"))],
  "glossary": ["ใช้คำในพจนานุกรม: แอป (ไม่ใช่ แดชบอร์ด), ผู้ช่วย (ไม่ใช่ AI), ไม่มีคำว่า Node", (x) => /แดชบอร์ด|dashboard|\bAI\b|\bNode\b|token/i.test(x.text)],
  "unit-format": ["หน่วยติดตัวเลข 60% และไม่มีช่องว่างก่อน ? ! %", (x) => /\d\s%|\s[?!]/.test(x.text)],
  "length": ["ยาวไม่เกิน 230 ตัวอักษร (วิธีใช้ไม่เกิน 330)", (x) => x.text.length > (x.kind === "help" ? 330 : 230)],
  "quick-label": ["ปุ่มลัดไม่เกิน 20 ตัวอักษร", (x) => (x.kind === "quick" || x.kind === "label") && x.text.length > 20],
  "alert-card": ["การ์ดแจ้งเตือนทุกแบบมีหัวข้อ เหตุผล ข้อแนะนำ และเวลา", () => ["pm-warn", "pm-danger", "offline", "filter"].some((k) => all.filter((x) => x.id.startsWith("flex.alert." + k + ".text")).length < 4)],
  "command-in-quotes": ["คำสั่งที่ให้พิมพ์ต้องอยู่ในเครื่องหมายคำพูด \"...\" (พิมพ์ \"ข้อมูล\")", (x) => x.kind !== "term" && /พิมพ์(?!คำ|ถาม| ?")/.test(x.text)],
  "command-list-arrow": ["รายการหลายคำสั่ง: บรรทัดละหนึ่งคำสั่ง ขึ้นต้น -> แล้วคำสั่งใน \"...\" และ – คำอธิบาย", (x) => x.text.split("\n").some((l) => l.startsWith("->") && !/^-> "[^"]+"( – .+)?$/.test(l))],
  "no-trailing-space": ["ไม่มีช่องว่างท้ายบรรทัด", (x) => x.id !== "T.adviceLabel" && /[ \t]\n|[ \t]$/.test(x.text)],
};

for (const [id, [desc, bad]] of Object.entries(RULES)) {
  test(`copy lint: ${id} (${desc})`, () => {
    const broken = all.filter(bad).map((x) => x.id);
    assert.deepEqual(broken, [], "strings that break the rule: " + broken.join(", "));
  });
}

test("copy: every command in the help list is exactly parseable and one canonical word per command", () => {
  const cmds = C.COMMANDS.map((c) => c.say);
  assert.equal(new Set(cmds).size, cmds.length);
  for (const say of cmds) assert.notEqual(parseCommand(say).cmd, "ask", say + " must be a command, not a question for the assistant");
  for (const q of [...C.MENU_QUICK, ...C.FAN_QUICK]) assert.notEqual(parseCommand(q).cmd, "ask", "quick reply " + q);
  assert.equal(C.HELP.split("\n").filter((l) => / – /.test(l)).length, C.COMMANDS.length);
  for (const l of C.HELP.split("\n").filter((l) => l.startsWith("->"))) assert.match(l, /^-> "[^"]+"/);
});

test("tolerant parsing: variants, spacing, full-width and Thai digits, polite endings", () => {
  const f = (t) => JSON.stringify(parseCommand(t));
  for (const t of ["พัดลม60", "พัดลม 60%", "พัดลม ６０", "พัดลม ๖๐ ค่ะ", "เปิดพัดลม 60 ครับ", "  พัดลม   60  "]) assert.equal(f(t), '{"cmd":"fan","arg":60}', t);
  for (const t of ["พัดลมออโต้", "พัดลมอัตโนมัติ", "พัดลม ออโต้ ครับ", "fan auto"]) assert.equal(f(t), '{"cmd":"fan","arg":"auto"}', t);
  assert.equal(f("เปิดพัดลมแรงสุด"), '{"cmd":"fan","arg":100}');
  for (const t of ["เลิกเชื่อม", "ยกเลิก", "ยกเลิกการเชื่อม", "unlink"]) assert.equal(parseCommand(t).cmd, "unlink", t);
  for (const t of ["วิธีใช้", "ช่วยเหลือ", "เมนู", "?", ""]) assert.equal(parseCommand(t).cmd, "help", t);
  for (const t of ["แอป", "เปิดแอป", "แดชบอร์ด"]) assert.equal(parseCommand(t).cmd, "dashboard", t);
  assert.equal(parseCommand("ข้อมูลหน่อยค่ะ").cmd, "status");
  assert.equal(parseCommand("ห้องนี้ฝุ่นเยอะไหมคะ").cmd, "ask");
});

test("unlink asks first with a confirm template, nothing to type", () => {
  const m = require("../functions/line.js").confirmUnlink();
  assert.equal(m.template.type, "confirm");
  assert.deepEqual(m.template.actions.map((a) => a.data), ["unlink=yes", "unlink=no"]);
  assert.deepEqual(require("../functions/line.js").parsePostback("unlink=yes"), { cmd: "unlink", yes: true });
});

test("alert cards: tone by PM2.5 band, snooze only for non-critical, reason from a fresh cause, altText leads with level, room and number", () => {
  const line = require("../functions/line.js");
  const now = 1_800_000_000, APP = "https://liff.line.me/x";
  const mk = (n, extra = {}) => line.flexAlert({ type: "pm_high", level: "warn", title: "PM2.5 สูง", text: `PM2.5 ${n} µg/m³ เกิน 35`, ts: now }, APP, { now, ...extra });
  const warn = mk(58, { cause: { cause: "cooking", ts: now - 60 } }), danger = mk(96), mid = mk(30);
  assert.equal(warn.contents.header.backgroundColor, "#f0a04b"); assert.equal(danger.contents.header.backgroundColor, "#ef6a5b");
  assert.equal(danger.contents.footer.contents.length, 1, "danger is critical: no snooze");
  assert.equal(warn.contents.footer.contents.length, 2); assert.equal(warn.contents.footer.contents[1].action.label, "เงียบ 1 ชม.");
  assert.match(warn.altText, /^เตือน · ห้องนั่งเล่น ฝุ่นสูง 58 · /);
  assert.equal(warn.contents.body.contents[1].text, "น่าจะมาจากการทำอาหาร");
  assert.match(mk(58, { cause: { cause: "cooking", ts: now - 7200 } }).contents.body.contents[1].text, /PM2\.5 58 µg\/m³ อยู่ในระดับไม่ดี/);   // a stale cause is not used
  assert.equal(mid.contents.body.contents[2].text, "เปิดพัดลมไว้ และเลี่ยงทำสิ่งที่ทำให้เกิดฝุ่น");
  const off = line.flexAlert({ type: "node_offline", level: "crit", title: "x", text: "เครื่องฟอกอากาศไม่ส่งข้อมูลมา 30 วินาที", ts: now }, APP, { now });
  assert.equal(off.contents.body.contents[0].text, "ห้องนั่งเล่น เครื่องออฟไลน์"); assert.equal(off.contents.footer.contents.length, 1);
  const rec = line.flexRecovered(35, APP, { now });
  assert.match(rec.altText, /^ดีขึ้นแล้ว · ห้องนั่งเล่น ฝุ่นลดแล้ว 35/); assert.equal(rec.contents.footer.contents.length, 1);
  for (const f of [warn, danger, off, rec]) assert.ok(f.altText.length <= 400 && f.contents.header.contents[0].url.startsWith("https://"));
});
test("a copied help line is understood", () => {
  assert.deepEqual(parseCommand('-> "พัดลม 60" – ตั้งพัดลมเป็น 60%'), { cmd: "fan", arg: 60 });
  assert.equal(parseCommand('"ข้อมูล"').cmd, "status");
  assert.equal(parseCommand('-> "ห้องฝุ่นเยอะไหม"').cmd, "ask");
});
