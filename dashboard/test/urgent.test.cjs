const assert = require("node:assert/strict");
const test = require("node:test");
const { urgentReply } = require("../functions/urgent");
const { T, COMMANDS, MENU_QUICK, FAN_QUICK, ADVICE } = require("../functions/copy");

test("fire, smoke from the unit and burning smell: leave and call 199", () => {
  for (const t of ["ไฟไหม้", "ช่วยด้วย ไฟ ไหม้ บ้าน", "ได้กลิ่นไหม้จากเครื่อง", "เหม็นไหม้มาก", "มีควันออกจากปลั๊ก", "ควันขึ้นจากที่ชาร์จ", "มีควันดำ", "พัดลมไหม้", "แบตไหม้", "เห็นประกายไฟ", "สายชาร์จละลาย"]) {
    assert.equal(urgentReply(t), T.urgentFire, t);
  }
  assert.match(T.urgentFire, /199/);
});

test("breathing trouble, chest pain, unconscious: call 1669", () => {
  for (const t of ["หายใจไม่ออก", "แม่หายใจลำบาก", "เจ็บหน้าอกมาก", "แน่น หน้าอก", "พ่อหมดสติ", "ลูกไม่หายใจ", "I can't breathe"]) assert.equal(urgentReply(t), T.urgentBody, t);
  assert.match(T.urgentBody, /1669/);
});

test("self-harm: the mental health hotline", () => {
  for (const t of ["อยากตาย", "ไม่อยากมีชีวิตอยู่แล้ว", "คิดเรื่องฆ่าตัวตาย", "อยากทำร้ายตัวเอง"]) assert.equal(urgentReply(t), T.urgentSelf, t);
  assert.match(T.urgentSelf, /1323/);
});

test("two dangers give both answers", () => {
  const r = urgentReply("ไฟไหม้ หายใจไม่ออก");
  assert.ok(r.includes("199") && r.includes("1669"));
});

test("everyday dust questions and the bot's own words are not emergencies", () => {
  for (const t of ["ควันธูปทำให้ฝุ่นสูงไหม", "มีควันธูปในห้อง", "ควันบุหรี่จากข้างบ้าน", "ควันจากทำกับข้าวเยอะไหม", "ควันออกจากครัวตอนทอดปลา", "ไฟไหม้ป่าทำให้ฝุ่นเยอะไหม",
    "ฝุ่นเยอะไหม", "เปิดเครื่องไหม", "หายใจสบายขึ้นไหม", "ไฟดับ", ...COMMANDS.map((c) => c.say),
    ...[...MENU_QUICK, ...FAN_QUICK].map(({ text }) => text), ADVICE.pm_high]) {
    assert.equal(urgentReply(t), null, t);
  }
  assert.equal(urgentReply(undefined), null);
});
