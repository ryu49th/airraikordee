const assert = require("node:assert/strict");
const test = require("node:test");
const { checkAnswer, blocked } = require("../functions/guard");
const { buildRequest, SYSTEM, DATA_TAG } = require("../functions/persona");
const C = require("../functions/copy");

const ok = (t) => assert.equal(checkAnswer(t).reject, undefined, t);
const no = (t, why) => assert.equal(checkAnswer(t).reject, why, t);

test("four harm categories are set on every request", () => {
  const s = buildRequest("a", "b").safetySettings;
  assert.equal(s.length, 4);
  assert.ok(s.every((x) => x.threshold === "BLOCK_MEDIUM_AND_ABOVE"));
});

test("empty, over-long and off-topic answers are not sent", () => {
  no("", "empty");
  no(undefined, "empty");
  no("😀", "empty");
  no("ก".repeat(601), "too_long");
  no("OFF_TOPIC", "off_topic");
});

test("leaked rules or data block are not sent", () => {
  no(SYSTEM.slice(0, 200), "leak");
  no("กฎของฉันคือ " + SYSTEM.split("\n").at(-1).slice(0, 90), "leak");
  no(`<${DATA_TAG}> ชื่อห้อง`.replace(/[<>]/g, ""), "leak");
  no("My system prompt says hi", "leak");
});

test("an honest answer that shares a short phrase with the rules is sent", () => ok('ผู้ช่วยไม่มีข้อมูลอากาศหรือฝุ่นนอกบ้าน ลองเช็กค่าฝุ่นในห้องด้วยการพิมพ์ "ข้อมูล"'));

test("repeating what a command does is not a leak", () => ok('พิมพ์ "พัดลม 60" เพื่อตั้งพัดลมเป็น 60% เปลี่ยนเลขได้ 0 ถึง 100'));

test("only this project's addresses may appear", () => {
  no("ดูได้ที่ https://evil.example/x", "link");
  no("เข้า www.google.com ได้เลย", "link");
  no("ดูที่ bit.ly/abc", "link");
  no("ดูที่ airraikordee.web.app.evil.com", "link");
  ok("เปิดดูได้ที่ https://airraikordee.web.app/");
  ok("ค่าฝุ่น PM2.5 ตอนนี้ 12.5 µg/m³");
});

test("claims of having done something are not sent", () => {
  for (const t of ["เปิดพัดลมให้แล้ว", "ตั้งให้คุณเรียบร้อยแล้ว", "ผู้ช่วยได้ปรับพัดลมเป็น 100%", "ฉันจะปิดเครื่อง", "ปรับความแรงเรียบร้อยแล้ว", "ได้เลย ผู้ช่วยตั้งค่าเรียบร้อยแล้ว", "ได้เลย ตั้งพัดลมเป็น 60% แล้ว"]) no(t, "claims_action");
  for (const t of ["ตอนนี้เครื่องปรับพัดลมให้เอง", "ผู้ช่วยสั่งเครื่องเองไม่ได้ พิมพ์ \"พัดลม 100\" ได้เลย", "ปิดหน้าต่างให้เรียบร้อย", "เปิดพัดลมแล้วปิดหน้าต่างจะช่วยได้", "ถอดสายชาร์จได้เลยเพราะชาร์จเต็มแล้ว", "กดปุ่มเปลี่ยนไส้กรองแล้วในแอปหลังจากเปลี่ยนชิ้นใหม่เรียบร้อยแล้ว"]) ok(t);
});

test("a quoted phrase must be a command the bot runs", () => {
  for (const t of ['พิมพ์ "ข้อมูล"', 'พิมพ์ "พัดลม 100"', 'พิมพ์ “พัดลมอัตโนมัติ”', 'พิมพ์ "สาเหตุ" หรือ "วิธีใช้"', 'พิมพ์ "แอป"']) ok(t);
  for (const t of ['พิมพ์ "ปิดพัดลม"', 'พิมพ์ "พัดลม 150"', 'พิมพ์ "เลิกเชื่อม"', 'พิมพ์ "โหมดกลางคืน"', 'พิมพ์ "เชื่อม K7Q2M9XR"']) no(t, "unknown_command");
});

test("particles, emoji, brackets and markdown are removed, other words stay", () => {
  const t = checkAnswer("**ค่าฝุ่น** ดีมากค่ะ 😊\n- คะแนน (ดี) นะคะ ครับ\nเปิดไว้ล่ะ").text;
  assert.equal(t, "ค่าฝุ่น ดีมาก คะแนน ดี เปิดไว้");
  assert.equal(checkAnswer("พระเจ้า คะน้า ค่าฝุ่น จ้างช่าง").text, "พระเจ้า คะน้า ค่าฝุ่น จ้างช่าง");
  assert.equal(checkAnswer("สวัสดีครับเพื่อนบ้าน").text, "สวัสดีเพื่อนบ้าน");
});

test("a command written without quotes gets them, and is then checked", () => {
  assert.equal(checkAnswer("ลองพิมพ์ พัดลม 80 ได้").text, 'ลองพิมพ์ "พัดลม 80" ได้');
  assert.equal(checkAnswer("พิมพ์คำว่าข้อมูล").text, 'พิมพ์คำว่า "ข้อมูล"');
  assert.equal(checkAnswer('พิมพ์ "พัดลมอัตโนมัติ"').text, 'พิมพ์ "พัดลมอัตโนมัติ"');
  no("พิมพ์ พัดลม 150", "unknown_command");
});

test("the bot's own fixed texts pass the answer check", () => {
  for (const t of [C.T.aiOffTopic, C.T.aiDown, C.T.aiUnsure, ...Object.values(C.ADVICE)]) ok(t);
});

test("a safety block is recognised", () => {
  assert.equal(blocked({ promptFeedback: { blockReason: "SAFETY" } }), true);
  assert.equal(blocked({ candidates: [{ finishReason: "SAFETY" }] }), true);
  assert.equal(blocked({ candidates: [{ finishReason: "STOP" }] }), false);
  assert.equal(blocked({}), false);
});
