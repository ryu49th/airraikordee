// Run: npm run e2e   (MQTT broker on MQTT_PORT, default 11884; PY = python with paho-mqtt, PyYAML, requests;
//                     MINUTES = how long to watch the page, default 2; SHOTS = folder for screenshots)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { SECRET, FAKE_PORT } from "./fake-env.mjs";
const EMU_PASS = ["emulator", "only", "pw"].join("-");

const here = fileURLToPath(new URL(".", import.meta.url));
const gateway = join(here, "../../gateway");
const publicDir = join(here, "../public");
const MQTT_PORT = process.env.MQTT_PORT || "11884";
const PY = process.env.PY || "python3";
const MINUTES = Number(process.env.MINUTES || 2);
const SHOTS = process.env.SHOTS || join(here, "shots");
const NS = "demo-ab", DB = "http://127.0.0.1:9000", DEV = "airraikordee-01", WEB_PORT = 5070;
const AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:";
const EMAIL = "owner-e2e@example.com", PASS = "pw-123456";
mkdirSync(SHOTS, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (server, port) => new Promise((r) => server.listen(port, "127.0.0.1", r));

const replies = [], pushes = [];
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/v2/bot/message/reply") replies.push(JSON.parse(body).messages[0].text);
    if (req.url === "/v2/bot/message/push") pushes.push(JSON.parse(body).messages[0].text);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
});

// static server for public/, with a config.js that points at the emulators (never written into the repo)
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const config = `export const firebaseConfig = {apiKey:"fake",projectId:"${NS}",databaseURL:"${DB}?ns=${NS}",emulator:true};
export const devLogin = {email:"${EMAIL}",password:"${EMU_PASS}"};`;
const web = http.createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname.replace(/\/$/, "/index.html");
  if (path === "/config.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(config); }
  try {
    const data = await readFile(join(publicDir, normalize(path)));
    res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});

const db = async (method, path, value) => {
  const r = await fetch(`${DB}/${path}.json?ns=${NS}`, { method, headers: { Authorization: "Bearer owner" }, body: value === undefined ? undefined : JSON.stringify(value) });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
  return r.json();
};
const signUp = async (email) => {
  const r = await fetch(AUTH + "signUp?key=fake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASS, returnSecureToken: true }) });
  return (await r.json()).localId;
};
const say = async (text) => {
  const body = JSON.stringify({ events: [{ type: "message", replyToken: "rt", source: { type: "user", userId: "U1" }, message: { type: "text", text } }] });
  const n = replies.length;
  await fetch("http://127.0.0.1:5001/demo-ab/asia-southeast1/lineWebhook", { method: "POST", body, headers: { "Content-Type": "application/json", "x-line-signature": crypto.createHmac("sha256", SECRET).update(body).digest("base64") } });
  return replies.slice(n).join("\n");
};

const children = [];
function run(name, args) {
  const out = createWriteStream(join(SHOTS, name + ".log"));
  const child = spawn(PY, args, { cwd: gateway, env: { ...process.env, PYTHONPATH: gateway, PYTHONUNBUFFERED: "1",
    MQTT_HOST: "127.0.0.1", MQTT_PORT, MQTT_USER: "", MQTT_PASS: "", FIREBASE_DB_URL: DB, FIREBASE_API_KEY: "fake",
    DEVICE_ID: DEV, DEVICE_PASSWORD: PASS, DISCORD_WEBHOOK_URL: "" } });
  child.stdout.pipe(out);
  child.stderr.pipe(out, { end: false });
  child.on("exit", (code) => { if (!child.stopping) log("EXITED", name, code); });
  children.push(child);
}

let browser;
try {
  await listen(fake, FAKE_PORT);
  await listen(web, WEB_PORT);
  const rules = await readFile(join(here, "../database.rules.json"), "utf8");
  await fetch(`${DB}/.settings/rules.json?ns=${NS}`, { method: "PUT", headers: { Authorization: "Bearer owner" }, body: rules });
  const uid = await signUp(EMAIL);
  await signUp(`device-${DEV}@devices.airraikordee.example`);
  await db("PUT", `users/${uid}/devices/${DEV}`, { code: "AB12-CD34" });
  await db("PUT", `devices/${DEV}/config`, { pm_alert: 5, pm_alert_min: 1, alert_cooldown_min: 15, fan_mode: "auto", night_enabled: false });

  run("sim_node1", ["-m", "tools.sim_node1", "--host", "127.0.0.1", "--port", MQTT_PORT, "--no-keys", "--seed", "1", "--dust-every", "60"]);
  run("sim_node2", ["-m", "tools.sim_node2", "--host", "127.0.0.1", "--port", MQTT_PORT, "--no-keys"]);
  for (const m of ["brain.decision", "health.health"]) run(m, ["-m", m]);
  for (const m of ["cloud.uploader", "cloud.config_listener"]) run(m, [join(here, "gateway_emulator.py"), m]);
  await sleep(8000);

  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 384, height: 710 }, deviceScaleFactor: 2.8125, colorScheme: "dark" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${WEB_PORT}/`);
  await page.waitForFunction(() => /\d/.test(document.getElementById("pm-value").textContent), null, { timeout: 30000 });
  log("overview is showing data");

  await page.click('a[data-tab="settings"]');
  await page.click("#line-code-btn");
  await page.waitForSelector("#line-code-box:not([hidden])");
  const command = await page.textContent("#line-code");
  await page.locator("#line-code-box").scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, "settings-line-code.png") });
  assert.match(await say(command), /เชื่อมเรียบร้อย/);
  await page.waitForFunction(() => document.getElementById("line-status").textContent === "เชื่อมกับ LINE แล้ว", null, { timeout: 15000 });
  await page.locator("#line-status").scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, "settings-line-linked.png") });
  log("linked through the page");
  log("bot status:", (await say("ข้อมูล")).replace(/\n/g, " | "));

  await say("พัดลม 90");
  await page.click('a[data-tab="overview"]');
  await page.waitForFunction(() => document.getElementById("fan").textContent.startsWith("90%"), null, { timeout: 60000 });
  log("fan command from LINE reached the unit and the page shows 90%");
  await say("พัดลม ออโต้");

  const samples = [];
  for (let i = 0; i <= MINUTES * 4; i++) {
    const s = await page.evaluate(() => ({ pm: document.getElementById("pm-value").textContent, conn: document.getElementById("conn").textContent, updated: document.getElementById("pm-updated").textContent }));
    samples.push(s);
    if (i % 4 === 0) log("minute", i / 4, "PM", s.pm, s.conn, s.updated, "alerts pushed", pushes.length);
    if (i < MINUTES * 4) await sleep(15000);
  }
  assert.ok(samples.every((s) => s.conn === "ออนไลน์"), "page went offline");
  assert.ok(new Set(samples.map((s) => s.pm)).size > 3, "PM value did not change");
  await page.screenshot({ path: join(SHOTS, "overview.png") });
  for (const tab of ["health", "history", "alerts"]) {
    await page.click(`a[data-tab="${tab}"]`);
    if (tab === "history") await page.click('button[data-range="7d"]');
    await sleep(1500);
    await page.screenshot({ path: join(SHOTS, tab + ".png"), fullPage: true });
  }

  await page.setViewportSize({ width: 360, height: 710 });
  for (const tab of ["overview", "history", "charge", "alerts", "health", "settings"]) {
    await page.click(`a[data-tab="${tab}"]`);
    await sleep(300);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 0, `${tab} scrolls sideways by ${over}px at 360`);
  }
  log("no sideways scroll at 360 px");
  log("pushed to LINE:", JSON.stringify(pushes));
  assert.ok(pushes.some((t) => t.includes("PM2.5")), "no PM alert reached LINE");
  log("page errors:", JSON.stringify(errors));
  assert.deepEqual(errors, []);
  log("E2E PASSED");
} catch (e) {
  console.error("E2E FAILED:", e.message);
  process.exitCode = 1;
} finally {
  for (const c of children) { c.stopping = true; c.kill("SIGINT"); }
  if (browser) await browser.close();
  fake.close(); web.close();
  setTimeout(() => process.exit(), 2000).unref();
}
