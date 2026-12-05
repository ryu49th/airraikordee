const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createPushBudget, monthKey } = require("../functions/push-budget");
const { deliverAlert } = require("../functions/alert-delivery");
const line = require("../functions/line");

const T0 = Date.parse("2026-12-10T05:00:00Z") / 1000;
const MONTH = "2026-12";

// like the real database, a transaction first runs on an empty local cache and runs again when that guess was wrong
function fakeDb(seed = {}) {
  const data = new Map();
  const clone = (v) => (v === undefined || v === null ? null : structuredClone(v));
  function put(p, v) {
    for (const k of [...data.keys()]) if (k === p || k.startsWith(p + "/")) data.delete(k);
    if (v === null) return;
    if (typeof v === "object") for (const [k, x] of Object.entries(v)) put(p + "/" + k, x);
    else data.set(p, v);
  }
  function get(p) {
    if (data.has(p)) return data.get(p);
    let out = null;
    for (const [k, v] of data) {
      if (!k.startsWith(p + "/")) continue;
      const parts = k.slice(p.length + 1).split("/");
      let at = (out ??= {});
      for (const part of parts.slice(0, -1)) at = at[part] ??= {};
      at[parts.at(-1)] = v;
    }
    return out;
  }
  for (const [k, v] of Object.entries(seed)) put(k, v);
  const ref = (p) => ({
    get: async () => ({ val: () => clone(get(p)) }),
    async transaction(update) {
      let guess = null;
      for (;;) {
        const next = update(clone(guess));
        if (next === undefined) return { committed: false };
        await new Promise(setImmediate);
        const real = get(p);
        if (JSON.stringify(real) !== JSON.stringify(guess)) { guess = clone(real); continue; }
        put(p, next);
        return { committed: true };
      }
    },
  });
  return { ref, get, put, val: async (p) => clone(get(p)) };
}

function setup({ seed = {}, quota = null, consumption = null, users = 1 } = {}) {
  const links = {};
  for (let i = 1; i <= users; i++) {
    links["lineLinks/U" + i + "/uid"] = "u" + i;
    links["users/u" + i + "/devices/unit/code"] = "AB12CD34";
  }
  const db = fakeDb({ ...links, ...seed });
  const world = { db, sent: [], logs: [], time: T0, fail: () => false, lineReads: [] };
  world.budget = createPushBudget({
    ref: db.ref,
    now: () => world.time,
    log: { warn: (...a) => world.logs.push(a), error: () => {} },
    lineGet: async (p) => {
      world.lineReads.push(p);
      const out = p === "message/quota" ? quota : consumption;
      if (out instanceof Error) throw out;
      return out;
    },
    send: async (to) => {
      await new Promise(setImmediate);
      if (world.fail(to)) return false;
      world.sent.push(to);
      return true;
    },
  });
  let n = 0;
  world.alert = (type, extra = {}) => {
    const a = { ts: world.time, type, level: type === "node_offline" ? "crit" : "warn", title: "t", text: "PM2.5 50 µg/m³", ...extra };
    return deliverAlert({ val: db.val, budget: world.budget, now: () => world.time }, "unit", "k" + ++n, a, async () => ({ type: "text", text: "m" }));
  };
  world.count = () => db.get("ops/linePush/count/" + MONTH);
  world.skipped = () => db.get("ops/linePush/skipped/" + MONTH);
  return world;
}
const at = (used) => ({ ["ops/linePush/count/" + MONTH]: used });

test("the month key follows Bangkok time", () => {
  assert.equal(monthKey(Date.parse("2026-11-30T16:59:59Z") / 1000), "2026-11");
  assert.equal(monthKey(Date.parse("2026-11-30T17:00:00Z") / 1000), "2026-12");
});

test("missing settings mean enabled with monthly and daily defaults", async () => {
  assert.deepEqual(await setup().budget.settings(), { enabled: true, cap: 250, dailyCap: 50 });
});

test("the global switch stops every push and counts each recipient", async () => {
  const w = setup({ seed: { "ops/linePush/enabled": false }, users: 2 });
  await w.alert("node_offline");
  assert.equal(await w.budget.session(false)("U1", "x"), false);
  assert.deepEqual(w.sent, []);
  assert.deepEqual(w.skipped(), { disabled: 3 });
  assert.equal(w.count(), null);
  assert.equal(w.db.get("ops/linePush/dedupe"), null);
});

test("disabled and capped pushes leave the gateway alert unchanged", async () => {
  const alertPath = "devices/unit/alerts/gateway-key";
  const alert = { ts: T0, type: "pm_high", level: "warn", title: "PM", text: "PM2.5 50 µg/m³" };
  for (const [setting, value, reason] of [["enabled", false, "disabled"], ["dailyCap", 0, "daily"], ["monthlyCap", 0, "cap"]]) {
    const w = setup({ seed: { [alertPath]: alert, ["ops/linePush/" + setting]: value } });
    await deliverAlert({ val: w.db.val, budget: w.budget, now: () => T0 },
      "unit", "gateway-key", await w.db.val(alertPath), async () => ({ type: "text", text: "m" }));
    assert.deepEqual(w.db.get("devices/unit/alerts"), { "gateway-key": alert });
    assert.deepEqual(w.sent, []);
    assert.deepEqual(w.skipped(), { [reason]: 1 });
  }
});

test("concurrent recipients share the Bangkok daily cap and critical pushes can exceed it", async () => {
  const w = setup({ seed: { "ops/linePush/dailyCap": 2 }, users: 4 });
  w.time = Date.parse("2026-12-10T16:59:59Z") / 1000;
  const normal = w.budget.session(false);
  await w.alert("charge_fault");
  assert.equal(w.sent.length, 2);
  assert.deepEqual(w.skipped(), { daily: 2 });
  assert.equal(await w.budget.session(true)("U1", "x"), true);
  assert.equal(w.db.get("ops/linePush/dayCount/2026-12-10"), 3);
  assert.equal(w.count(), 3);
  w.time += 1;
  assert.equal(await normal("U1", "x"), true);
  assert.equal(w.db.get("ops/linePush/dayCount/2026-12-11"), 1);
  assert.equal(w.count(), 4);
});

test("a monthly rejection releases the daily reservation", async () => {
  const w = setup({ seed: { ...at(250), "ops/linePush/dayCount/2026-12-10": 1 } });
  assert.equal(await w.budget.session(false)("U1", "x"), false);
  assert.equal(w.db.get("ops/linePush/dayCount/2026-12-10"), 1);
  assert.deepEqual(w.skipped(), { cap: 1 });
});

test("the per-device switch still applies and uses no budget", async () => {
  const w = setup({ seed: { "devices/unit/config/notify/line/enabled": false } });
  await w.alert("node_offline");
  assert.deepEqual(w.sent, []);
  assert.equal(w.count(), null);
});

test("each recipient is counted and a failed send is released", async () => {
  const w = setup({ users: 3 });
  w.fail = (to) => to === "U2";
  await w.alert("pm_high");
  assert.deepEqual(w.sent.sort(), ["U1", "U3"]);
  assert.equal(w.count(), 2);
  assert.equal(w.db.get("ops/linePush/dayCount/2026-12-10"), 2);
});

test("non-critical stops at cap - 50, critical at cap, each logged once a month", async () => {
  const w = setup({ seed: at(199) });
  const normal = w.budget.session(false), urgent = w.budget.session(true);
  assert.equal(await normal("U1", "x"), true);
  assert.equal(await normal("U1", "x"), false);
  assert.equal(await normal("U1", "x"), false);
  assert.equal(w.logs.length, 1);
  w.db.put("ops/linePush/count/" + MONTH, 249);
  assert.equal(await urgent("U1", "x"), true);
  assert.equal(await urgent("U1", "x"), false);
  assert.equal(await urgent("U1", "x"), false);
  assert.equal(await normal("U1", "x"), false);
  assert.equal(w.logs.length, 2);
  assert.equal(w.count(), 250);
  assert.deepEqual(w.skipped(), { reserve: 2, cap: 3 });
  w.time = Date.parse("2027-01-02T00:00:00Z") / 1000;
  assert.equal(await normal("U1", "x"), true);
});

test("concurrent reservations never pass the limit, also when LINE reports more than we counted", async () => {
  for (const options of [{ seed: at(245) }, { consumption: { totalUsage: 245 } }]) {
    const w = setup(options);
    const push = w.budget.session(true);
    await Promise.all(Array.from({ length: 12 }, () => push("U1", "x")));
    assert.equal(w.sent.length, 5);
    assert.equal(w.count(), 250);
  }
});

test("the higher usage and the lower limit win", async () => {
  const lineHigher = setup({ seed: at(3), consumption: { totalUsage: 200 } });
  assert.equal(await lineHigher.budget.session(false)("U1", "x"), false);
  const oursHigher = setup({ seed: at(200), consumption: { totalUsage: 3 } });
  assert.equal(await oursHigher.budget.session(false)("U1", "x"), false);
  const lowLimit = setup({ seed: at(100), quota: { type: "limited", value: 100 } });
  assert.equal(await lowLimit.budget.session(true)("U1", "x"), false);
  const highLimit = setup({ seed: { ...at(100), "ops/linePush/monthlyCap": 100 }, quota: { type: "limited", value: 500 } });
  assert.equal(await highLimit.budget.session(true)("U1", "x"), false);
  const unlimited = setup({ seed: at(100), quota: { type: "none" } });
  assert.equal(await unlimited.budget.session(true)("U1", "x"), true);
});

test("a failed LINE read falls back to our count, and LINE is read once per event", async () => {
  const w = setup({ seed: at(10), quota: new Error("down"), consumption: new Error("down"), users: 3 });
  await w.alert("pm_high");
  assert.equal(w.sent.length, 3);
  assert.equal(w.count(), 13);
  assert.deepEqual(w.lineReads.sort(), ["message/quota", "message/quota/consumption"]);
});

test("a card shown as urgent is critical: it uses the reserve and ignores snooze", async () => {
  const urgent = { text: "PM2.5 96 µg/m³" };
  assert.equal(line.flexAlert({ type: "pm_high", level: "warn", title: "t", ...urgent }, "u").contents.header.backgroundColor, line.C.ALERT.color.crit);
  const seed = { ...at(220), "devices/unit/config/notify/line/snooze_until": T0 + 3600 };
  const w = setup({ seed });
  await w.alert("pm_high", urgent);
  assert.equal(w.sent.length, 1);
  const calm = setup({ seed: at(220) });
  await calm.alert("pm_high");
  assert.equal(calm.sent.length, 0);
  assert.deepEqual(calm.skipped(), { reserve: 1 });
  assert.equal(calm.db.get("ops/linePush/dedupe"), null);
});

test("pm_high repeats only after 60 minutes, per device", async () => {
  const w = setup();
  await w.alert("pm_high");
  w.time += 3599;
  await w.alert("pm_high");
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.skipped(), { dedupe: 1 });
  w.time += 1;
  await w.alert("pm_high");
  assert.equal(w.sent.length, 2);
  assert.equal(typeof await w.budget.claim("other", "pm_high", "z"), "function");
});

test("types without a window are not deduplicated", async () => {
  const w = setup();
  await w.alert("stop_pressed");
  await w.alert("stop_pressed");
  assert.equal(w.sent.length, 2);
});

test("a flapping sensor pushes once per six hours", async () => {
  const w = setup();
  await w.alert("sensor_fail");
  w.time += 400;
  await w.alert("sensor_fail");
  assert.equal(w.sent.length, 1);
  w.time += 6 * 3600;
  await w.alert("sensor_fail");
  assert.equal(w.sent.length, 2);
});

test("offline repeats after 24 hours or once every node was back for a while", async () => {
  const health = (a, b) => ({ node1_last_seen: a, node2_last_seen: b });
  const w = setup();
  await w.alert("node_offline");
  w.time += 3600;
  w.db.put("devices/unit/health", health(T0 - 30, w.time));
  await w.alert("node_offline");
  w.db.put("devices/unit/health", health(T0 + 60, w.time));
  await w.alert("node_offline");
  assert.equal(w.sent.length, 1);
  w.db.put("devices/unit/health", health(T0 + 1000, w.time));
  await w.alert("node_offline");
  assert.equal(w.sent.length, 2);
  w.time += 86400;
  w.db.put("devices/unit/health", null);
  await w.alert("node_offline");
  assert.equal(w.sent.length, 3);
});

test("filter_clogged repeats after 24 hours or a new filter", async () => {
  const w = setup({ seed: { "devices/unit/health/filter_hours": 300 } });
  await w.alert("filter_clogged");
  w.time += 3600;
  w.db.put("devices/unit/health/filter_hours", 301);
  await w.alert("filter_clogged");
  assert.equal(w.sent.length, 1);
  w.db.put("devices/unit/health/filter_hours", 0.5);
  await w.alert("filter_clogged");
  assert.equal(w.sent.length, 2);
  w.time += 3600;
  w.db.put("devices/unit/config/filter_reset_ts", w.time - 60);
  await w.alert("filter_clogged");
  assert.equal(w.sent.length, 3);
  w.time += 86399;
  await w.alert("filter_clogged");
  assert.equal(w.sent.length, 3);
  w.time += 1;
  await w.alert("filter_clogged");
  assert.equal(w.sent.length, 4);
});

test("concurrent triggers send once", async () => {
  const w = setup();
  await Promise.all([w.alert("pm_high"), w.alert("pm_high"), w.alert("pm_high")]);
  assert.equal(w.sent.length, 1);
  assert.equal(w.count(), 1);
});

test("a failed send does not start the window", async () => {
  const w = setup();
  w.fail = () => true;
  await w.alert("pm_high");
  assert.equal(w.db.get("ops/linePush/dedupe"), null);
  assert.equal(w.count(), 0);
  w.fail = () => false;
  await w.alert("pm_high");
  assert.equal(w.sent.length, 1);
});

test("a message that cannot be built gives the window back", async () => {
  const w = setup();
  await assert.rejects(deliverAlert({ val: w.db.val, budget: w.budget, now: () => T0 }, "unit", "k", { type: "pm_high", level: "warn", title: "t" }, async () => { throw new Error("no"); }));
  assert.equal(w.db.get("ops/linePush/dedupe"), null);
});

test("one delivered recipient is enough to start the window", async () => {
  const w = setup({ users: 2 });
  w.fail = (to) => to === "U2";
  await w.alert("pm_high");
  await w.alert("pm_high");
  assert.deepEqual(w.sent, ["U1"]);
});

test("only the budget sends pushes, and replies bypass it", () => {
  const source = fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8");
  assert.equal(source.split("message/push").length, 2);
  assert.match(source, /send: \(to, m\) => lineApi\("message\/push"/);
  assert.match(source, /const reply = \(replyToken, m\) => lineApi\("message\/reply"/);
});

test("no database rule gives clients access to ops", () => {
  const text = fs.readFileSync(path.join(__dirname, "../database.rules.json"), "utf8");
  const { rules } = JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || ""));
  assert.equal(rules[".read"], false);
  assert.equal(rules[".write"], false);
  assert.equal(Object.hasOwn(rules, "ops"), false);
  assert.deepEqual(Object.keys(rules).filter((k) => k.startsWith("$")), []);
});
