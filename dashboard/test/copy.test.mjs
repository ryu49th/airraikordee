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
  "no-or-between-commands": ["ไม่ใช้ \"หรือ\" ต่อสองคำสั่งในบรรทัดเดียว", (x) => x.kind === "help" && /หรือ/.test(x.text.split("\n").filter((l) => / – /.test(l)).join("\n"))],
  "glossary": ["ใช้คำในพจนานุกรม: แอป (ไม่ใช่ แดชบอร์ด), ผู้ช่วย (ไม่ใช่ AI), ไม่มีคำว่า Node", (x) => /แดชบอร์ด|dashboard|\bAI\b|\bNode\b|token/i.test(x.text)],
  "unit-format": ["หน่วยติดตัวเลข 60% และไม่มีช่องว่างก่อน ? ! %", (x) => /\d\s%|\s[?!]/.test(x.text)],
  "length": ["ยาวไม่เกิน 230 ตัวอักษร (วิธีใช้ไม่เกิน 330)", (x) => x.text.length > (x.kind === "help" ? 330 : 230)],
  "quick-label": ["ปุ่มลัดไม่เกิน 20 ตัวอักษร", (x) => (x.kind === "quick" || x.kind === "label") && x.text.length > 20],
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
