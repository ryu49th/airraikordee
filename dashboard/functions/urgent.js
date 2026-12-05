const C = require("./copy");

// incense, candle and cooking smoke are everyday dust questions, so smoke counts only with a word that says something is wrong
const FIRE = /ไฟไหม้(?!ป่า|หญ้า|อ้อย)|ไฟลุก|เพลิงไหม้|กลิ่น(?:เหม็น)?ไหม้|เหม็นไหม้|(?:เครื่อง|พัดลม|ปลั๊ก|สายไฟ|สายชาร์จ|ที่ชาร์จ|แบต(?:เตอรี่)?|มอเตอร์|กล่อง)(?:กำลัง)?ไหม้|(?:ปลั๊ก|สายไฟ|สายชาร์จ)ละลาย|(?:มีควัน|ควัน(?:ขึ้น|ออก|ลอย)(?:มา)?(?:จาก)?)(?:ออก|ขึ้น|ดำ|โขมง|จาก(?:เครื่อง|พัดลม|ปลั๊ก|สาย|ที่ชาร์จ|แบต|กล่อง|มอเตอร์)|เครื่อง|ปลั๊ก)|ควัน(?:ดำ|โขมง)|ประกายไฟ|ไฟช็อ[ตร]|ไฟฟ้าลัดวงจร|onfire|burningsmell|smellsburn/i;
const BODY = /หายใจ(?:ไม่ออก|ลำบาก|ไม่ได้|ไม่ทัน|ติดขัด)|(?:ไม่|หยุด)หายใจ|(?:แน่น|เจ็บ)หน้าอก|หมดสติ|ไม่รู้สึกตัว|เป็นลม|ชักเกร็ง|หอบ(?:หนัก|มาก)|หอบหืดกำเริบ|can'?tbreathe|cannotbreathe|chestpain|unconscious/i;
const SELF = /อยากตาย|ฆ่าตัวตาย|(?:ทำร้าย|ฆ่า)ตัวเอง|ไม่อยากมีชีวิต|ไม่อยากอยู่(?:แล้ว|ต่อ|บนโลก)|อยากจบชีวิต|อยากหายไปจากโลก|กรีด(?:แขน|ข้อมือ)|suicide|killmyself/i;

const CASES = [[SELF, "urgentSelf"], [FIRE, "urgentFire"], [BODY, "urgentBody"]];

// these replies skip the model and the daily limit, and they also reach a chat that is not linked
function urgentReply(text) {
  const t = String(text ?? "").replace(/[\s​-‍﻿.]+/g, "");
  const found = CASES.filter(([re]) => re.test(t)).map(([, key]) => C.T[key]);
  return found.length ? found.join("\n\n") : null;
}

module.exports = { urgentReply };
