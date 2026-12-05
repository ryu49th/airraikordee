const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createAssistant, dayOf, PER_USER_PER_DAY, DEFAULT_DAILY_CAP } = require("../functions/assistant");
const { parseCommand, withQuickReplies } = require("../functions/line");
const { T } = require("../functions/copy");

const NOW = Date.parse("2026-12-10T05:00:00Z") / 1000;
const DAY = "2026-12-10";

// like the real database, a transaction first runs on an empty cache and runs again when that guess was wrong
function setup(seed = {}) {
  const data = new Map(Object.entries(seed));
  const get = (p) => structuredClone(data.get(p) ?? null);
  const ref = (p) => ({
    get: async () => ({ val: () => get(p) }),
    async transaction(update) {
      let guess = null;
      for (;;) {
        const next = update(structuredClone(guess));
        if (next === undefined) return { committed: false };
        await new Promise(setImmediate);
        if (JSON.stringify(get(p)) !== JSON.stringify(guess)) { guess = get(p); continue; }
        data.set(p, next);
        return { committed: true };
      }
    },
  });
  const w = { data, get, calls: [], logs: [], loading: 0, reply: () => answer("ตอนนี้ค่าฝุ่นอยู่ในระดับดี") };
  w.ai = createAssistant({
    ref, now: () => NOW, lastChild: async () => null,
    log: { error: (...a) => w.logs.push(a.join(" ")) },
    onStart: () => { w.loading++; },
    callModel: async (body) => { w.calls.push(body); return w.reply(); },
  });
  w.ask = (q = "ฝุ่นเยอะไหม", who = "U1") => w.ai.ask(who, "u1", "unit", q);
  w.used = (who = "U1") => get("aiUse/" + who)?.[DAY] ?? 0;
  w.total = () => get("ops/ai/count")?.[DAY] ?? 0;
  return w;
}
const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const answer = (text) => json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] });
const fail = (name) => () => { const e = new Error("secret detail"); e.name = name; throw e; };

test("an answered question counts for the user and the project", async () => {
  const w = setup({ "devices/unit/telemetry/node1/latest": { ts: NOW, pm25: 21 }, "users/u1/devices/unit/room": "ห้องนอน" });
  assert.equal(await w.ask(), "ตอนนี้ค่าฝุ่นอยู่ในระดับดี");
  assert.deepEqual([w.used(), w.total(), w.loading], [1, 1, 1]);
  assert.match(w.calls[0].contents[0].parts[0].text, /ห้องนอน[\s\S]*21 µg/);
});

test("the day follows Bangkok time", () => {
  assert.equal(dayOf(Date.parse("2026-12-10T16:59:59Z") / 1000), "2026-12-10");
  assert.equal(dayOf(Date.parse("2026-12-10T17:00:00Z") / 1000), "2026-12-11");
});

test("the 16th question of the day gets the limit text and no model call; yesterday does not count", async () => {
  const w = setup({ "aiUse/U1": { [DAY]: PER_USER_PER_DAY - 1 }, "aiUse/U2": { "2026-12-09": 15 } });
  assert.equal(await w.ask(), "ตอนนี้ค่าฝุ่นอยู่ในระดับดี");
  assert.equal(await w.ask(), 'วันนี้ถามผู้ช่วยครบ 15 ข้อแล้ว ถามใหม่ได้พรุ่งนี้ ระหว่างนี้พิมพ์ "ข้อมูล" เพื่อดูค่าฝุ่นได้ตลอด');
  assert.deepEqual([w.calls.length, w.used(), w.total()], [1, 15, 1]);
  await w.ask("x", "U2");
  assert.equal(w.used("U2"), 1);
});

const RESTING = 'วันนี้ผู้ช่วยพักแล้ว กลับมาพรุ่งนี้ พิมพ์ "ข้อมูล" ดูค่าฝุ่นได้ตามปกติ';

test("the project cap and the switch rest the assistant without using the user's questions", async () => {
  for (const seed of [{ "ops/ai/count": { [DAY]: DEFAULT_DAILY_CAP } }, { "ops/ai/dailyCap": 0 }, { "ops/ai/enabled": false }]) {
    const w = setup(seed);
    assert.equal(await w.ask(), RESTING);
    assert.deepEqual([w.calls.length, w.used()], [0, 0]);
  }
  const w = setup({ "ops/ai/dailyCap": 2 });
  await w.ask(); await w.ask("a", "U2");
  assert.equal(await w.ask("a", "U3"), RESTING);
  assert.equal(w.total(), 2);
});

test("a failed model call gives the question back and says what happened", async () => {
  const cases = [
    [() => json({}, 429), RESTING],
    [() => json({}, 500), T.aiDown],
    [() => json({}, 400), T.aiDown],
    [fail("TimeoutError"), "ผู้ช่วยตอบช้ากว่าปกติ ลองถามอีกครั้ง"],
    [fail("TypeError"), T.aiDown],
    [() => json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] }), T.aiUnsure],
  ];
  for (const [reply, want] of cases) {
    const w = setup({ "aiUse/U1": { [DAY]: 3 } });
    w.reply = reply;
    assert.equal(await w.ask(), want);
    assert.equal(w.used(), 3, want);
  }
});

test("off-topic, blocked and rejected answers still count", async () => {
  for (const [reply, want] of [
    [() => answer("OFF_TOPIC"), T.aiOffTopic],
    [() => json({ promptFeedback: { blockReason: "SAFETY" } }), T.aiOffTopic],
    [() => answer("เปิดพัดลมให้แล้ว"), T.aiUnsure],
  ]) {
    const w = setup();
    w.reply = reply;
    assert.equal(await w.ask(), want);
    assert.equal(w.used(), 1);
  }
});

test("logs carry a reason, never the question, the answer or an error message", async () => {
  for (const reply of [() => answer("เปิดพัดลมให้แล้ว ความลับ"), fail("SyntaxError"), () => json({}, 500)]) {
    const w = setup();
    w.reply = reply;
    await w.ask("คำถามลับ");
    assert.ok(w.logs.length);
    assert.doesNotMatch(w.logs.join(" "), /ลับ|secret|ให้แล้ว/);
  }
});

test("every assistant message offers a command that works, and gets quick replies", () => {
  for (const text of [T.quota(15), T.aiResting, T.aiOffTopic]) assert.equal(parseCommand(text.match(/"([^"]+)"/)[1]).cmd, "status");
  for (const text of [T.quota(15), T.aiResting, T.aiSlow, T.aiDown, T.aiUnsure]) assert.ok(withQuickReplies(text).quickReply.items.length);
  const src = fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8");
  assert.match(src, /typeof text === "string"\) text = line\.withQuickReplies/);
  assert.match(src, /reply\(ev\.replyToken, line\.withQuickReplies\(urgent\)\)/);
});

test("a request the system can run comes back as a command, not as model prose", async () => {
  const w = setup();
  w.reply = () => answer("CMD: พัดลม 100");
  assert.deepEqual(await w.ask("เร่งพัดลมให้สุดเลย"), { cmd: "fan", arg: 100 });
  w.reply = () => answer("CMD: ข้อมูล");
  assert.deepEqual(await w.ask("ตอนนี้ฝุ่นเป็นไง"), { cmd: "status" });
  assert.equal(w.used(), 2);
});

test("the fan is left alone when the user only asked for advice or said nothing about it", async () => {
  const w = setup();
  w.reply = () => answer("CMD: พัดลม 100");
  assert.equal(await w.ask("ควรเปิดพัดลมแรงกว่านี้ไหม"), T.aiSuggest("พัดลม 100"));
  assert.equal(await w.ask("สวัสดี"), T.aiSuggest("พัดลม 100"));
  for (const q of ["อย่าเพิ่งเปิดพัดลมนะ", "ไม่เปิดพัดลมนะ", "พัดลมเปิดอยู่ไหม", "พัดลมแรงไหม", "พัดลมเสียงดังจัง"])
    assert.equal(await w.ask(q), T.aiSuggest("พัดลม 100"), q);
  assert.deepEqual(await w.ask("ช่วยเร่งพัดลมให้สุดเลยได้ไหม"), { cmd: "fan", arg: 100 });
});

test("commands the model may not run never reach the system", async () => {
  const w = setup();
  for (const raw of ["CMD: เลิกเชื่อม", "CMD: เชื่อม ABCD2345", "CMD: พัดลม 500", "ได้เลย CMD: พัดลม 60"]) {
    w.reply = () => answer(raw);
    assert.equal(await w.ask("พัดลม"), T.aiUnsure, raw);
  }
});

test("a polite sentence around a command runs without the model", () => {
  assert.deepEqual(parseCommand("ช่วยเปิดพัดลมแรง ๆ หน่อย"), { cmd: "fan", arg: 100 });
  assert.deepEqual(parseCommand("ขอเปิดพัดลม 40 ได้ไหมครับ"), { cmd: "fan", arg: 40 });
  assert.deepEqual(parseCommand("ขอข้อมูลหน่อยค่ะ"), { cmd: "status" });
  assert.equal(parseCommand("ช่วยเลิกเชื่อมให้ที").cmd, "ask");
  assert.deepEqual(parseCommand("ขอสาเหตุได้ไหม?"), { cmd: "cause" });
  assert.deepEqual(parseCommand("ขอข้อมูลให้หน่อยครับ"), { cmd: "status" });
  for (const q of ["พัดลม 60 ดีไหม", "ช่วยเปิดพัดลม 1ๆ0", "ช่วย เปิดพัดลม 100 " + "ๆ".repeat(290) + " แต่ไม่เปิดนะ"])
    assert.equal(parseCommand(q).cmd, "ask", q);
});

test("a remark about the fan never changes it, a clear order does", async () => {
  const { chosenCommand } = require("../functions/guard.js");
  for (const q of ["พัดลมแรงจัง", "พัดลมเสียงดังเกินไป", "พัดลมแรง", "ลมเบาจัง", "พัดลมเปิดแรงไปแล้ว"])
    assert.ok(chosenCommand("CMD: พัดลม 100", q).suggest, q);
  for (const q of ["เปิดพัดลมแรงสุด", "พัดลมเบาลงหน่อย", "ช่วยเร่งพัดลมที", "ปรับพัดลมเป็น 60", "พัดลมแรงขึ้น"])
    assert.ok(chosenCommand("CMD: พัดลม 100", q).command, q);
});
