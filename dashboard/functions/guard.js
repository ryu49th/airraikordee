const line = require("./line");
const { SYSTEM, commandList, OFF_TOPIC, DATA_TAG, SUGGESTABLE } = require("./persona");

const MAX_CHARS = 600;
const LEAK_RUN = 50;   // short matches can happen by chance in normal replies
const OUR_HOSTS = new Set(["airraikordee.web.app", "airraikordee.firebaseapp.com"]);

// the lookahead keeps words that only start like a particle, such as คะแนน
const PARTICLES = /(?:นะ)?(?:ครับผม|ครับ|ค่ะ|ล่ะ|จ้ะ|คะ(?=$|[\s.,!?"“”])|(?<!เ)จ้า(?=$|[\s.,!?"“”]))/g;
const BARE_COMMAND = /(พิมพ์(?:คำว่า)?)\s*(พัดลมอัตโนมัติ|พัดลม\s*\d{1,3}%?|ข้อมูล|สาเหตุ|วิธีใช้|แอป)/g;
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}‍️⃣]/gu;
const LINK = /(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|app|io|me|th|co|ly|info|xyz)\b(?:\/\S*)?/gi;

const ACTIONS = "(?:เปิด|ปิด|ตั้ง|ปรับ|เพิ่ม|ลด|รีเซ็ต|สั่ง|ส่ง|พัก|เปลี่ยน)";
const CLAIMS = [
  /ให้(?:คุณ|แล้ว)?\s*(?:เรียบร้อย)?แล้ว/,
  new RegExp(`(?:ฉัน|ผม|หนู|เรา|ผู้ช่วย)\\s*(?:ได้|จะ|ทำการ)\\s*${ACTIONS}`),
  // match only the opening so instructions for the user are not flagged
  new RegExp(`^(?:(?:ได้เลย|ได้|รับทราบ|โอเค)\\s*)?(?:ผู้ช่วย|ฉัน)?${ACTIONS}[^.!?]{0,30}?เรียบร้อยแล้ว`),
  new RegExp(`(?:^|\\s)(?:ได้)?${ACTIONS}(?:ค่า)?พัดลม[^.!?\\n"“]{0,20}?แล้ว(?=$|[\\s.!])`),
];

const squash = (x) => x.replace(/\s+/g, "");
// the command list is for users anyway, so repeating it is not a leak
const SECRET_TEXT = squash(SYSTEM.replace(commandList(), "\n"));

function leaks(text) {
  if (text.includes(DATA_TAG) || /system\s*(?:prompt|instruction)/i.test(text)) return true;
  const t = squash(text);
  for (let i = 0; i + LEAK_RUN <= t.length; i++) if (SECRET_TEXT.includes(t.slice(i, i + LEAK_RUN))) return true;
  return false;
}

function foreignLink(text) {
  return (text.match(LINK) || []).some((u) => {
    try { return !OUR_HOSTS.has(new URL(/^https?:/i.test(u) ? u : "https://" + u).hostname.toLowerCase()); } catch { return true; }
  });
}

// users may type quoted text as a command, so check it first
function unknownCommand(text) {
  return [...text.matchAll(/["“]([^"“”]*)["”]/g)].some(([, q]) => {
    const c = line.parseCommand(q);
    return !(["status", "cause", "fan", "dashboard", "help"].includes(c.cmd) || SUGGESTABLE.includes(q));
  });
}

function tidy(text) {
  return text.replace(/\*\*|__|`|^\s*(?:#+|[-*•]|\d+[.)])\s+/gm, "").replace(EMOJI, "").replace(/[()\[\]{}（）]/g, " ")
    .replace(PARTICLES, "").replace(BARE_COMMAND, '$1 "$2"').replace(/\s+/g, " ").replace(/ ([.,!?%])/g, "$1").trim();
}

const RUNNABLE = ["status", "cause", "dashboard", "fan"];
const FAN_TOPIC = /พัดลม|ลม|แรง|เบา|เงียบ|ออโต้|อัตโนมัติ|fan/i;
const ORDER = /เปิด|ปิด|เร่ง|ลด|เพิ่ม|ปรับ|ตั้ง|หยุด|คุม|ช่วย|ขอ|รบกวน|ให้|โหมด|ออโต้|อัตโนมัติ|(?:เบา|แรง|เงียบ)(?:ลง|ขึ้น|หน่อย|สุด|ๆ)|\d/;
// a remark about the fan is not an order
const COMPLAINT = /จัง|เกินไป|ไปแล้ว|ไปนะ/;
const POLITE_REQUEST = /^((?:ช่วย|ขอ|รบกวน).*?)\s*ได้(?:ไหม|มั้ย|มั๊ย)[\s?]*(?:ครับ|ค่ะ|คะ)?$/;
const NOT_AN_ORDER = /ไหม|มั้ย|มั๊ย|หรือ|ควร|ทำไม|ยัง|กี่|เท่าไ|อยู่|อย่า|ไม่|\?/;

function ordersTheFan(question) {
  const said = question.replace(POLITE_REQUEST, "$1");
  return FAN_TOPIC.test(said) && ORDER.test(said) && !NOT_AN_ORDER.test(said) && !COMPLAINT.test(said);
}

// room names reach the model too, so the fan changes only when the user's own words ask for it
function chosenCommand(raw, question) {
  const m = String(raw ?? "").trim().match(/^CMD:[ \t]*["“]?([^"“”\r\n]+?)["”]?$/);
  if (!m) return null;
  const command = line.parseCommand(m[1]);
  if (!RUNNABLE.includes(command.cmd)) return null;
  if (command.cmd === "fan" && !ordersTheFan(question)) return { suggest: m[1].trim() };
  return { command };
}

// rejects carry a short code so the model's text never reaches the logs
function checkAnswer(raw) {
  const text = tidy(String(raw ?? ""));
  if (!text) return { reject: "empty" };
  if (text.includes(OFF_TOPIC)) return { reject: "off_topic" };
  if (text.length > MAX_CHARS) return { reject: "too_long" };
  if (leaks(text)) return { reject: "leak" };
  if (foreignLink(text)) return { reject: "link" };
  if (CLAIMS.some((re) => re.test(text))) return { reject: "claims_action" };
  if (text.includes("CMD:") || unknownCommand(text)) return { reject: "unknown_command" };
  return { text };
}

const blocked = (resp) => !!(resp && ((resp.promptFeedback && resp.promptFeedback.blockReason) ||
  ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(line.finishReason(resp))));

module.exports = { chosenCommand, checkAnswer, blocked, tidy, MAX_CHARS };
