const C = require("./copy");
const line = require("./line");

const ROOM_MAX = 30;
const ADVICE_MAX = 120;
const ALERT_RECENT_S = 24 * 3600;
const CLOGGED_RATIO = 0.7;   // same limit as the dashboard (public/js/logic.js); a test keeps the two equal
const ALERT_NAME = {
  pm_high: "ค่าฝุ่นสูง", pm_recovered: "ค่าฝุ่นลดลงแล้ว", node_offline: "อุปกรณ์ขาดการติดต่อ", uart_fail: "สั่งงานพัดลมไม่สำเร็จ",
  charge_cut_temp: "หยุดชาร์จเพราะร้อนเกิน", charge_fault: "ที่ชาร์จผิดปกติ", battery_low: "แบตใกล้หมด", charge_full: "ชาร์จเต็มแล้ว",
  filter_clogged: "ไส้กรองเริ่มตัน", stop_pressed: "มีการกดปุ่มหยุด",
};

const num = (x) => typeof x === "number" && Number.isFinite(x);
const fresh = (record, now) => !!record && num(record.ts) && now - record.ts <= line.STALE_S;

// free text from users or the unit goes into the model's input, so it must not be able to close the data block or add lines
function clean(text, max) {
  return String(text ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/[<>{}\[\]`"“”]/g, "")
    .replace(/airraikordee-\d+/gi, "").replace(/\s+/g, " ").trim().slice(0, max);
}

function filterLine(health, alerts) {
  const ratio = health && health.fan_rpm_ratio;
  const clogged = (num(ratio) && ratio < CLOGGED_RATIO) || (Array.isArray(alerts) && alerts.includes("filter_clogged"));
  const state = clogged ? "เริ่มตัน ควรเปลี่ยน" : num(ratio) ? "ยังไม่พบว่าตัน" : "ยังประเมินไม่ได้";
  const hours = health && num(health.filter_hours) ? ` ใช้งานมาแล้ว ${Math.round(health.filter_hours)} ชั่วโมง` : "";
  return "ไส้กรอง: " + state + hours;
}

function chargerLines(n2, now) {
  if (!fresh(n2, now)) return ["ที่ชาร์จ: ไม่ทราบ ไม่มีข้อมูลใหม่จากที่ชาร์จ", "แบต: ไม่ทราบ"];
  return [
    "ที่ชาร์จ: " + (Object.hasOwn(C.CHARGE, n2.mode) ? C.CHARGE[n2.mode] : "ไม่ทราบ"),
    "แบต: " + (num(n2.est_percent) ? `${Math.round(n2.est_percent)}%` : "ไม่ทราบเปอร์เซ็นต์"),
  ];
}

function fanModeLine(config) {
  if (config && config.fan_mode === "manual" && num(config.manual_fan_pct)) return `การคุมพัดลม: ตั้งเองไว้ที่ ${config.manual_fan_pct}%`;
  if (config && config.fan_mode === "auto") return "การคุมพัดลม: อัตโนมัติ";
  return "การคุมพัดลม: ไม่ทราบ";
}

function nightLine(state, config) {
  const mode = state && state.mode;
  const now = mode === "night" ? "เปิดอยู่ตอนนี้ พัดลมถูกจำกัดความแรง" : Object.hasOwn(C.MODE, mode) ? "ไม่ได้เปิดอยู่ตอนนี้" : "ไม่ทราบ";
  const time = /^\d\d:\d\d$/;
  const span = config && time.test(config.night_start) && time.test(config.night_end) ? ` ตั้งเวลาไว้ ${config.night_start} ถึง ${config.night_end}` : "";
  return "โหมดกลางคืน: " + now + span;
}

function liveLines(d, now) {
  const { n1, env, state, config } = d;
  const pm = num(n1.pm25_corrected) ? n1.pm25_corrected : n1.pm25;
  const out = [
    "สถานะเครื่อง: ออนไลน์ อัปเดต " + line.ago(n1.ts, now),
    "ค่าฝุ่น PM2.5 ในห้อง: " + (num(pm) ? `${Math.round(pm)} µg/m³ ระดับ${line.pmBand(pm)}` : "ไม่ทราบ เซนเซอร์ฝุ่นอ่านค่าไม่ได้"),
  ];
  if (config && num(config.pm_alert)) out.push(`ค่าฝุ่นที่ตั้งให้แจ้งเตือน: เกิน ${config.pm_alert} µg/m³`);
  const air = fresh(env, now) ? env : {};
  out.push("อุณหภูมิ: " + (num(air.temp_c) ? `${air.temp_c.toFixed(1)} °C` : "ไม่ทราบ"));
  out.push("ความชื้น: " + (num(air.rh) ? `${Math.round(air.rh)}%` : "ไม่ทราบ"));
  out.push("ความแรงพัดลมตอนนี้: " + (num(n1.fan_pct) ? `${Math.round(n1.fan_pct)}%` : "ไม่ทราบ"));
  out.push(fanModeLine(config), nightLine(state, config));
  if (state && Object.hasOwn(C.MODE, state.mode) && state.mode !== "night") out.push("การทำงานของหัวพัดลม: " + C.MODE[state.mode]);
  out.push(filterLine(d.health, state && state.alerts), ...chargerLines(d.n2, now));
  return out;
}

function offlineLines(d, now) {
  const n1 = d.n1;
  if (!n1 || !num(n1.ts)) return ["สถานะเครื่อง: ยังไม่มีข้อมูลจากเครื่อง ไม่ทราบค่าใด ๆ ในห้อง"];
  const pm = num(n1.pm25_corrected) ? n1.pm25_corrected : n1.pm25;
  const out = ["สถานะเครื่อง: ออฟไลน์ ข้อมูลล่าสุด " + line.ago(n1.ts, now), "ค่าปัจจุบันในห้อง: ไม่ทราบ"];
  if (num(pm)) out.push(`ค่าฝุ่น PM2.5 ครั้งสุดท้ายก่อนออฟไลน์: ${Math.round(pm)} µg/m³`);
  out.push(fanModeLine(d.config));
  return out;
}

function causeLine(cause, now) {
  if (!cause || !cause.cause) return "สาเหตุฝุ่นล่าสุด: ยังไม่มีผลวิเคราะห์";
  const parts = ["สาเหตุฝุ่นล่าสุด: " + (Object.hasOwn(C.CAUSE, cause.cause) ? C.CAUSE[cause.cause] : "ยังไม่ทราบ")];
  if (num(cause.confidence)) parts.push(`ความมั่นใจ ${Math.round(cause.confidence * 100)}%`);
  if (num(cause.ts)) parts.push("วิเคราะห์เมื่อ " + line.ago(cause.ts, now));
  const advice = clean(cause.advice_th, ADVICE_MAX);
  if (advice) parts.push("คำแนะนำจากเครื่อง " + advice);
  return parts.join(" ");
}

function alertLine(alert, now) {
  if (!alert || !num(alert.ts) || now - alert.ts > ALERT_RECENT_S) return "แจ้งเตือนล่าสุด: ไม่มีใน 24 ชั่วโมงที่ผ่านมา";
  const name = Object.hasOwn(ALERT_NAME, alert.type) ? ALERT_NAME[alert.type] : "แจ้งเตือนจากเครื่อง";
  return `แจ้งเตือนล่าสุด: ${name} ${line.ago(alert.ts, now)}`;
}

// d = { room, n1, n2, env, state, health, config, cause, alert }; every part may be missing
function buildContext(d, now) {
  const room = clean(d.room, ROOM_MAX);
  return [
    "ชื่อห้องที่ผู้ใช้ตั้ง: " + (room || "ไม่ได้ตั้ง"),
    ...(fresh(d.n1, now) ? liveLines(d, now) : offlineLines(d, now)),
    causeLine(d.cause, now),
    alertLine(d.alert, now),
    "ฝุ่นและอากาศนอกบ้าน: ไม่มีข้อมูล เครื่องวัดเฉพาะในห้อง",
  ].join("\n");
}

// only named paths are read, so ids, the owner and secrets never reach the model
async function loadDeviceData(read, lastChild, uid, deviceId) {
  const at = (p) => read("devices/" + deviceId + "/" + p);
  const [room, n1, n2, env, state, health, config, cause, alert] = await Promise.all([
    read("users/" + uid + "/devices/" + deviceId + "/room"),
    at("telemetry/node1/latest"), at("telemetry/node2/latest"), at("env/latest"), at("state"), at("health"), at("config"), at("cause/latest"),
    lastChild("devices/" + deviceId + "/alerts"),
  ]);
  return { room, n1, n2, env, state, health, config, cause, alert };
}

module.exports = { buildContext, loadDeviceData, clean, CLOGGED_RATIO, ALERT_NAME };
