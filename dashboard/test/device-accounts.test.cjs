const assert = require("node:assert/strict");
const test = require("node:test");
const { claimDevice } = require("../functions/device-accounts");

function database(seed) {
  let state = structuredClone(seed);
  function reference(path) {
    return {
      child: (childPath) => reference(path.concat(childPath.split("/"))),
      async transaction(change) {
        const current = path.reduce((value, key) => value?.[key], state) ?? null;
        change(null);
        const next = change(structuredClone(current));
        if (next === undefined) return { committed: false };
        if (!path.length) state = next;
        else {
          const parent = path.slice(0, -1).reduce((node, key) => node[key] ??= {}, state);
          parent[path.at(-1)] = next;
        }
        return { committed: true };
      },
    };
  }
  return { root: reference([]), read: () => structuredClone(state) };
}

const seedClaims = () => ({
  claims: {
    "AB12-CD34": { deviceId: "one", used: false },
    ZX98YU76: { deviceId: "two", used: false },
  },
});
const claim = (root, uid, code = "AB12-CD34", room = "ห้องนอน") =>
  claimDevice(root, { auth: { uid }, data: { code, room, uid: "ignored" } }, 1000);
const reason = (expected) => (error) =>
  error.code === "failed-precondition" && error.details?.reason === expected;

test("claim uses the token UID and atomically sets membership, room and used code", async () => {
  const { root, read } = database(seedClaims());
  assert.deepEqual(await claim(root, "first", " ab12cd34 ", " ห้องนอน "), { deviceId: "one" });
  const state = read();
  assert.deepEqual(state.users, { first: { devices: { one: { code: "AB12-CD34", room: "ห้องนอน" } } } });
  assert.deepEqual(state.devices.one, { owner_uid: "first", members: { first: true } });
  assert.equal(state.claims["AB12-CD34"].used, true);
  assert.deepEqual(await claim(root, "first", "AB12-CD34", "ignore"), { deviceId: "one" });
  assert.deepEqual(read().users, state.users);
  assert.deepEqual(await claim(root, "second", "ZX98-YU76"), { deviceId: "two" });
});

test("claim rejects unauthenticated users, malformed or missing codes, used codes and a second device", async () => {
  const { root, read } = database(seedClaims());
  await assert.rejects(claimDevice(root, { data: {} }), { code: "unauthenticated" });
  await assert.rejects(claim(root, "first", "../etc"), reason("bad_code"));
  await assert.rejects(claim(root, "first", "AAAA-0000"), reason("bad_code"));
  await claim(root, "first");
  await assert.rejects(claim(root, "second"), reason("code_used"));
  await assert.rejects(claim(root, "first", "ZX98YU76"), (error) => {
    assert.equal(error.message, "บัญชีนี้ผูกกับเครื่องแล้ว");
    return reason("already_has_device")(error);
  });
  assert.equal(read().claims.ZX98YU76.used, false);
  assert.equal(read().users.second, undefined);
});

test("concurrent claims cannot give two accounts the same code or one account two devices", async () => {
  const { root, read } = database(seedClaims());
  const results = await Promise.allSettled([
    claim(root, "first"), claim(root, "second"), claim(root, "first", "ZX98YU76"),
  ]);
  assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "rejected", "rejected"]);
  assert.deepEqual(Object.keys(read().users.first.devices), ["one"]);
  assert.equal(read().users.second, undefined);
});

test("invalid attempts spend the per-UID rate budget and the window resets", async () => {
  const { root } = database(seedClaims());
  for (let i = 0; i < 10; i++) {
    await assert.rejects(claim(root, "first", "bad"), reason("bad_code"));
  }
  await assert.rejects(claim(root, "first"), { code: "resource-exhausted" });
  assert.deepEqual(await claim(root, "second"), { deviceId: "one" });
  const request = { auth: { uid: "first" }, data: { code: "ZX98YU76" } };
  assert.deepEqual(await claimDevice(root, request, 61_000), { deviceId: "two" });
});
