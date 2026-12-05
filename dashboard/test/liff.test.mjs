import test from "node:test";
import assert from "node:assert/strict";
import { liffToken } from "../public/js/liff.js";

const cfg = { id: "L1", loginUrl: "https://x/lineLogin" };
const mk = (o) => ({ init: async () => {}, isLoggedIn: () => true, getIDToken: () => "idt", login() { this.loggedIn = true; }, ...o });
const res = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });

test("returns the custom token", async () => {
  let sent;
  const out = await liffToken(cfg, { liff: mk(), fetchFn: async (u, o) => { sent = [u, JSON.parse(o.body)]; return res(200, { token: "T", deviceId: "d1" })(); } });
  assert.deepEqual(out, { token: "T", deviceId: "d1" });
  assert.deepEqual(sent, ["https://x/lineLogin", { idToken: "idt" }]);
});
test("not logged in to LINE: redirects and returns null", async () => {
  const l = mk({ isLoggedIn: () => false });
  assert.equal(await liffToken(cfg, { liff: l, fetchFn: res(200, {}) }), null);
  assert.equal(l.loggedIn, true);
});
test("not linked tells how to link", async () => {
  await assert.rejects(liffToken(cfg, { liff: mk(), fetchFn: res(403, {}) }), /เชื่อม/);
});
test("other failure and missing token", async () => {
  await assert.rejects(liffToken(cfg, { liff: mk(), fetchFn: res(401, {}) }), /401/);
  await assert.rejects(liffToken(cfg, { liff: mk({ getIDToken: () => null }), fetchFn: res(200, {}) }), /ID token/);
});
