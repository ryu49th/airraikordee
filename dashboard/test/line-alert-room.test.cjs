const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const test = require("node:test");
const { compileFunction } = require("node:vm");

const index = require.resolve("../functions/index");
const source = fs.readFileSync(index, "utf8");
const requireFunction = createRequire(index);
const metaRoom = "devices/unit/meta/room";
const ownerUid = "devices/unit/owner_uid";
const ownerRoom = "users/owner/devices/unit/room";
const defaultRoom = "ห้องนั่งเล่น";

async function pushAlerts(values, alert = { type: "pm_high", level: "warn", title: "ฝุ่นสูง", text: "PM2.5 62" }) {
  const data = new Map(Object.entries({
    [ownerUid]: "owner",
    lineLinks: { U1: { uid: "member1" }, U2: { uid: "member2" } },
    "users/member1/devices/unit": { room: "Member one room" },
    "users/member2/devices/unit": { room: "Member two room" },
    ...values,
  }));
  const reads = [];
  const pushes = [];
  const db = {
    ref(path) {
      return {
        async get() {
          reads.push(path);
          const value = data.get(path);
          if (value instanceof Error) throw value;
          return { val: () => value ?? null };
        },
        async transaction(update) {
          const next = update(data.get(path) ?? null);
          if (next !== undefined) data.set(path, next);
          return { committed: next !== undefined };
        },
      };
    },
  };
  const trigger = (_options, handler) => handler;
  const param = () => ({ value: () => "test" });
  const stubs = {
    "firebase-functions/v2/https": { onCall: trigger, onRequest: trigger },
    "firebase-functions/v2/database": { onValueCreated: trigger, onValueDeleted: trigger },
    "firebase-functions/v2/scheduler": { onSchedule: trigger },
    "firebase-functions/logger": console,
    "firebase-functions/params": { defineSecret: param, defineString: param },
    "firebase-admin/app": { initializeApp() {} },
    "firebase-admin/database": { getDatabase: () => db },
    "firebase-admin/auth": {},
    "firebase-admin/storage": {},
    "./device-accounts": {},
    "./admin": {},
    "./sessions": {},
  };
  const fetch = async (url, options) => {
    if (url.endsWith("/message/push")) pushes.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({}) };
  };
  const functions = {};
  compileFunction(source, ["require", "exports", "fetch"], { filename: index })(
    (name) => stubs[name] ?? requireFunction(name), functions, fetch
  );
  await functions.lineAlert({ data: { val: () => alert }, params: { deviceId: "unit", key: "alert" } });
  assert.deepEqual(pushes.map(({ to }) => to).sort(), ["U1", "U2"]);
  return { reads, messages: pushes.map(({ messages }) => messages[0]) };
}

for (const [label, values, expected] of [
  ["prefers device metadata", { [metaRoom]: "Kitchen", [ownerRoom]: "Office" }, "Kitchen"],
  ["uses the owner's saved room for every member", { [ownerRoom]: "Office" }, "Office"],
  ["uses the default when neither room is saved", {}, defaultRoom],
  ["uses the owner room when the metadata read fails", { [metaRoom]: new Error("read failed"), [ownerRoom]: "Office" }, "Office"],
  ["uses the default when the owner room read fails", { [ownerRoom]: new Error("read failed") }, defaultRoom],
  ["uses the default when the owner lookup fails", { [ownerUid]: new Error("read failed") }, defaultRoom],
]) {
  test(`LINE alert ${label}`, async () => {
    const { messages, reads } = await pushAlerts(values);
    assert.deepEqual(messages.map((m) => m.contents.body.contents[0].text), Array(2).fill(`${expected} ฝุ่นสูง 62`));
    assert.equal(reads.filter((path) => path === metaRoom).length, 1);
    if (expected === "Kitchen") assert.equal(reads.includes(ownerUid), false);
    if (expected === "Office") assert.equal(reads.filter((path) => path === ownerRoom).length, 1);
  });
}

for (const [alert, heading] of [
  [{ type: "node_offline", level: "crit", title: "ออฟไลน์" }, "Office เครื่องออฟไลน์"],
  [{ type: "pm_recovered", level: "info", title: "ฝุ่นลดแล้ว" }, "Office ฝุ่นลดแล้ว"],
]) {
  test(`LINE ${alert.type} names the room for every member`, async () => {
    const { messages } = await pushAlerts({ [ownerRoom]: "Office" }, alert);
    assert.deepEqual(messages.map((m) => m.contents.body.contents[0].text), Array(2).fill(heading));
  });
}
