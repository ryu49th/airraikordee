const assert = require("node:assert/strict");
const test = require("node:test");
const { activeDeviceOf } = require("../functions/devices");

const resolve = (user) => activeDeviceOf("uid", async (path) => {
  assert.equal(path, "users/uid");
  return user;
});

test("the device map resolves a single link", async () => {
  assert.equal(await resolve({ devices: { unit: { code: "AB12CD34" } } }), "unit");
});

test("extra entries have a stable fallback and a valid selection takes priority", async () => {
  const devices = { second: true, first: true };
  assert.equal(await resolve({ devices }), "first");
  assert.equal(await resolve({ devices, selected_device: "second" }), "second");
  assert.equal(await resolve({ devices, selected_device: "stale" }), "first");
});

test("a missing account or empty device map has no active device", async () => {
  assert.equal(await resolve(null), null);
  assert.equal(await resolve({ devices: {}, selected_device: "stale" }), null);
});
