const C = require("./copy");
const line = require("./line");
const now = 1_800_000_000;
const APP = "https://liff.line.me/<LIFF_ID>";

function catalogue() {
  const out = [];
  const add = (id, where, kind, text) => { if (text != null && text !== "") out.push({ id, where, kind, text: String(text) }); };
  add("help", "ปุ่ม วิธีใช้ / พิมพ์ วิธีใช้", "help", C.HELP);
  add("welcome", "เพิ่มเพื่อนครั้งแรก", "text", C.WELCOME);
  add("how-to-link", "ยังไม่ได้เชื่อมบัญชี", "text", C.HOW_TO_LINK);
  add("ask-prompt", "ปุ่ม ถามผู้ช่วย", "text", C.ASK_PROMPT);
  for (const [k, v] of Object.entries(C.T)) add("T." + k, "ข้อความตอบ", "text", typeof v === "function" ? (k === "openApp" ? v(APP) : k.endsWith("Ago") || k === "updated" || k === "offline" ? v("5 นาทีที่แล้ว") : k === "muted" ? v("11:20") : k === "quota" ? v(15) : v(60)) : v);
  for (const [k, v] of Object.entries(C.ADVICE)) add("advice." + k, "คำแนะนำใต้แจ้งเตือน", "text", v);
  for (const [k, v] of Object.entries(C.BTN)) add("btn." + k, "ปุ่มในการ์ด", "label", v);
  C.MENU_QUICK.forEach(({ label }, i) => add("quick.menu." + i, "ปุ่มลัดใต้ข้อความ", "quick", label));
  C.FAN_QUICK.forEach(({ label }, i) => add("quick.fan." + i, "ปุ่มลัดหลังตั้งพัดลม", "quick", label));
  for (const [k, v] of Object.entries(C.PM_BANDS)) add("band." + k, "ระดับฝุ่น", "term", v[1]);
  for (const [k, v] of Object.entries(C.MODE)) add("mode." + k, "โหมดเครื่อง", "term", v);
  for (const [k, v] of Object.entries(C.CHARGE)) add("charge." + k, "สถานะที่ชาร์จ", "term", v);
  for (const [k, v] of Object.entries(C.CAUSE)) add("cause." + k, "สาเหตุฝุ่น", "term", v);
  const snap = { n1: { ts: now - 5, pm25: 17.4, fan_pct: 40 }, env: { temp_c: 29.4, rh: 62 }, state: { mode: "aim_person" }, n2: { mode: "CHARGING", est_percent: 74 } };
  add("status-text", "ตอบ ข้อมูล แบบข้อความ", "text", line.formatStatus(snap, now));
  add("status-offline", "ตอบ ข้อมูล ตอนออฟไลน์", "text", line.formatStatus({ n1: { ts: now - 700 } }, now));
  add("status-nopm", "ตอบ ข้อมูล ตอนเซนเซอร์เสีย", "text", line.formatStatus({ n1: { ts: now - 5, pm25: null } }, now));
  add("cause-text", "ตอบ สาเหตุ", "text", line.formatCause({ cause: "cooking", confidence: 0.74, advice_th: "เปิดพัดลมดูดควันหรือปิดประตูครัว", ts: now - 600 }, now));
  const alert = (type, level, title, text) => line.formatAlert({ type, level, title, text });
  add("alert.pm_high", "แจ้งเตือนฝุ่นสูง (ข้อความ)", "text", alert("pm_high", "warn", "PM2.5 สูง", "PM2.5 62 µg/m³ เกิน 35 นาน 10 นาที"));
  add("alert.node_offline", "แจ้งเตือนเครื่องออฟไลน์ (ข้อความ)", "text", alert("node_offline", "crit", "อุปกรณ์ออฟไลน์", "พัดลมฟอกอากาศ ไม่ส่งข้อมูลมา 30 วินาที"));
  const f = line.flexStatus(snap, now, APP);
  add("flex.status.altText", "การ์ดสถานะ altText", "alt", f.altText);
  const walk = (n, id) => { if (n && n.type === "text") add(id, "การ์ดสถานะ", "flex", n.text); (n && n.contents || []).forEach((c) => walk(c, id)); };
  walk(f.contents.body, "flex.status.text");
  const now2 = now;
  const alerts = {
    "pm-warn": [{ type: "pm_high", level: "warn", title: "PM2.5 สูง", text: "PM2.5 58 µg/m³ เกิน 35 นาน 10 นาที", ts: now2 }, { cause: { cause: "cooking", ts: now2 - 60 }, now: now2 }],
    "pm-danger": [{ type: "pm_high", level: "warn", title: "PM2.5 สูง", text: "PM2.5 96 µg/m³ เกิน 35 นาน 10 นาที", ts: now2 }, { now: now2 }],
    "offline": [{ type: "node_offline", level: "crit", title: "อุปกรณ์ออฟไลน์", text: "พัดลมฟอกอากาศไม่ส่งข้อมูลมา 30 วินาที", ts: now2 }, { now: now2 }],
    "filter": [{ type: "filter_clogged", level: "warn", title: "ไส้กรองอุดตัน", text: "รอบพัดลมเหลือ 62% ของไส้กรองใหม่ ควรเปลี่ยนไส้กรอง", ts: now2 }, { now: now2 }],
  };
  for (const [k2, [al, op]] of Object.entries(alerts)) {
    const fa = line.flexAlert(al, APP, op);
    add("flex.alert." + k2 + ".altText", "การ์ดแจ้งเตือน " + k2 + " altText", "alt", fa.altText);
    add("flex.alert." + k2 + ".label", "การ์ดแจ้งเตือน " + k2 + " ระดับ", "flex", fa.contents.header.contents[1].text);
    walk(fa.contents.body, "flex.alert." + k2 + ".text");
    fa.contents.footer.contents.forEach((b, n) => add("flex.alert." + k2 + ".btn" + n, "ปุ่มในการ์ดแจ้งเตือน", "label", b.action.label));
  }
  const fr = line.flexRecovered(35, APP, { now: now2 });
  add("flex.recovered.altText", "การ์ดฝุ่นลดแล้ว altText", "alt", fr.altText);
  walk(fr.contents.body, "flex.recovered.text");
  const w = line.flexWelcome(APP + "/register");
  add("flex.welcome.altText", "การ์ดต้อนรับ altText", "alt", w.altText);
  walk(w.contents.body, "flex.welcome.text");
  add("flex.welcome.btn", "ปุ่มการ์ดต้อนรับ", "label", w.contents.footer.contents[0].action.label);
  const cu = line.confirmUnlink();
  add("confirm.unlink", "ถามยืนยันเลิกเชื่อม", "text", cu.template.text);
  return out;
}
module.exports = { catalogue };
