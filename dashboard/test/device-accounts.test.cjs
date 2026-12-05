const assert = require("node:assert/strict");
const test = require("node:test");
const { claimDevice, leaveDevice } = require("../functions/device-accounts");

const { sendAlertToMembers } = require("../functions/devices");

function database(seed) {
  let nextKey = 0;
  let state = structuredClone(seed);
  function reference(path) {
    return {
      push: () => ({ key: "key-" + ++nextKey }),
      child: (childPath) => reference(path.concat(childPath.split("/"))),
      async get() {
        const value = path.reduce((node, key) => node?.[key], state) ?? null;
        return { val: () => structuredClone(value) };
      },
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
  assert.deepEqual(state.users, { first: { devices: { one: { code: "AB12-CD34", room: "ห้องนอน", claimedAt: 1000 } } } });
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

const seedMembers = () => ({
  users: {
    first: { devices: { one: { code: "AB12-CD34" } }, selected_device: "one" },
    second: { devices: { one: true } },
    third: { devices: { two: true } },
  },
  lineLinks: { LINE1: { uid: "first" }, LINE2: { uid: "second" }, LINE3: { uid: "third" } },
  devices: { one: { owner_uid: "first", members: { first: true, second: true }, telemetry: { ts: 42 } } },
  claims: { "AB12-CD34": { deviceId: "one", used: true } },
});
const leave = (root, uid, action = "leave", newOwnerUid) =>
  leaveDevice(root, { auth: { uid }, data: { deviceId: "one", action, newOwnerUid, uid: "first" } }, 1000);

test("a valid code adds a member without taking over an occupied device", async () => {
  const seed = seedMembers();
  seed.claims.ZX98YU76 = { deviceId: "one", used: false };
  const { root, read } = database(seed);
  await claim(root, "fourth", "ZX98YU76");
  assert.equal(read().devices.one.owner_uid, "first");
  assert.equal(read().devices.one.members.fourth, true);
});

test("leaving stops alerts only for the removed account and simultaneous retries audit once", async () => {
  const { root, read } = database(seedMembers());
  const recipients = async () => {
    const sent = [];
    const value = async (path) => path.split("/").reduce((node, key) => node?.[key], read());
    await sendAlertToMembers(value, async (to) => sent.push(to), "one", {});
    return sent.sort();
  };
  assert.deepEqual(await recipients(), ["LINE1", "LINE2"]);
  assert.deepEqual(await Promise.all([leave(root, "second"), leave(root, "second")]), [
    { ok: true, released: false }, { ok: true, released: false },
  ]);
  assert.deepEqual(await recipients(), ["LINE1"]);
  const state = read();
  assert.deepEqual(state.devices.one.members, { first: true });
  assert.equal(state.devices.one.owner_uid, "first");
  assert.deepEqual(Object.values(state.admin_audit), [{ uid: "second", action: "leave", deviceId: "one", ts: 1000 }]);
});

test("owner must transfer to another member or remove every link", async () => {
  const { root, read } = database(seedMembers());
  await assert.rejects(leave(root, "first"), reason("owner_has_members"));
  await assert.rejects(leave(root, "first", "transfer", "third"), reason("not_member"));
  await assert.rejects(leave(root, "first", "transfer", "first"), reason("not_member"));
  assert.equal(read().admin_audit, undefined);
  assert.deepEqual(await leave(root, "first", "transfer", "second"), { ok: true, released: false });
  assert.equal(read().devices.one.owner_uid, "second");
  assert.deepEqual(read().devices.one.members, { second: true });
  assert.equal(read().users.first.selected_device, undefined);
  assert.equal(read().users.first.devices.one, undefined);
  assert.deepEqual(await leave(root, "first", "transfer", "second"), { ok: true, released: false });
  assert.deepEqual(await leave(root, "second"), { ok: true, released: true });
  assert.deepEqual(read().devices.one, { telemetry: { ts: 42 } });
  assert.equal(read().claims["AB12-CD34"].used, true);
  assert.deepEqual(Object.values(read().admin_audit).map((a) => a.action), ["transfer", "release"]);
});

test("owner deletion removes every link including older reverse-only links", async () => {
  const seed = seedMembers();
  seed.users.legacy = { devices: { one: true } };
  const { root, read } = database(seed);
  assert.deepEqual(await leave(root, "first", "deleteForAll"), { ok: true, released: true });
  const state = read();
  assert.deepEqual(state.devices.one, { telemetry: { ts: 42 } });
  assert.equal(state.claims["AB12-CD34"].used, true);
  assert.equal(state.users.first.devices.one, undefined);
  assert.equal(state.users.second.devices.one, undefined);
  assert.equal(state.users.legacy.devices.one, undefined);
  assert.equal(state.users.third.devices.two, true);
  assert.deepEqual(Object.values(state.admin_audit), [{ uid: "first", action: "deleteForAll", deviceId: "one", ts: 1000 }]);
});

test("sole legacy client claimant can release and a stranger cannot leave", async () => {
  const seed = seedMembers();
  seed.devices.one = { telemetry: { ts: 42 } };
  delete seed.users.second;
  const { root, read } = database(seed);
  await assert.rejects(leaveDevice(root, { data: {} }), { code: "unauthenticated" });
  await assert.rejects(leave(root, "third", "deleteForAll"), reason("not_member"));
  assert.deepEqual(await leave(root, "first"), { ok: true, released: true });
  assert.equal(read().users.first.devices.one, undefined);
  assert.deepEqual(read().devices.one, { telemetry: { ts: 42 } });
});

test("leave has a separate per-UID rate budget", async () => {
  const { root } = database(seedMembers());
  for (let i = 0; i < 10; i++) {
    await assert.rejects(leave(root, "third"), reason("not_member"));
  }
  await assert.rejects(leave(root, "third"), { code: "resource-exhausted" });
  assert.deepEqual(await leave(root, "second"), { ok: true, released: false });
});

const as = (uid, token) => ({ auth: { uid, token }, data: { code: "AB12-CD34" } });
const password = (extra) => ({ firebase: { sign_in_provider: "password" }, email: "a@example.com", ...extra });
const custom = (extra) => ({ firebase: { sign_in_provider: "custom" }, auth_time: 500, ...extra });

test("claim and leave refuse device accounts and unverified email accounts", async () => {
  const { root, read } = database(seedClaims());
  const device = password({ email: "device-one@devices.airraikordee.example", email_verified: true });
  await assert.rejects(claimDevice(root, as("dev", device), 1000), (e) => e.code === "permission-denied" && e.details.reason === "device_account");
  await assert.rejects(leaveDevice(root, { ...as("dev", device), data: { deviceId: "one", action: "leave" } }, 1000), { code: "permission-denied" });
  await assert.rejects(claimDevice(root, as("u1", password({ email_verified: false })), 1000), (e) => e.details.reason === "email_unverified");
  assert.equal(read().claims["AB12-CD34"].used, false);
  assert.equal(read().device_account_limits, undefined);
  assert.deepEqual(await claimDevice(root, as("u1", password({ email_verified: true })), 1000), { deviceId: "one" });
});

test("a LINE session works only while its LINE link still points at the account", async () => {
  const seed = { ...seedClaims(), lineLinks: { Uaaa: { uid: "mail1" } } };
  const { root } = database(seed);
  await assert.rejects(claimDevice(root, as("mail2", custom({ line_sub: "Uaaa" })), 1000), { code: "unauthenticated" });
  await assert.rejects(claimDevice(root, as("mail1", custom({ line_sub: "Ubbb" })), 1000), { code: "unauthenticated" });
  await assert.rejects(claimDevice(root, as("mail1", custom({ line_sub: "../x" })), 1000), { code: "unauthenticated" });
  assert.deepEqual(await claimDevice(root, as("mail1", custom({ line_sub: "Uaaa" })), 1000), { deviceId: "one" });
  assert.deepEqual(await claimDevice(root, { ...as("line:Uccc", custom({ line_sub: "Uccc" })), data: { code: "ZX98YU76" } }, 1000), { deviceId: "two" });
});

test("custom-token sessions from before the cutoff are refused; password sessions are not", async () => {
  const seed = { ...seedClaims(), session_cutoff: { mail1: 600 } };
  const { root } = database(seed);
  await assert.rejects(claimDevice(root, as("mail1", custom({ auth_time: 600 })), 1000), { code: "unauthenticated" });
  await assert.rejects(claimDevice(root, as("mail1", custom({ auth_time: undefined })), 1000), { code: "unauthenticated" });
  assert.deepEqual(await claimDevice(root, as("mail1", password({ email_verified: true, auth_time: 100 })), 1000), { deviceId: "one" });
  const bound = database({ ...seedClaims(), session_cutoff: { mail1: 600 }, lineLinks: { Uaaa: { uid: "mail1" } } });
  assert.deepEqual(await claimDevice(bound.root, as("mail1", custom({ auth_time: 600, line_sub: "Uaaa" })), 1000), { deviceId: "one" });
  const fresh = database({ ...seedClaims(), session_cutoff: { mail1: 600 } });
  assert.deepEqual(await claimDevice(fresh.root, as("mail1", custom({ auth_time: 601 })), 1000), { deviceId: "one" });
});

test("repeating the claim with names saves them for the owner", async () => {
  const { root, read } = database(seedClaims());
  await claim(root, "first");
  await claimDevice(root, { auth: { uid: "first" }, data: { code: "AB12-CD34", house: " คอนโด ", room: "ห้องทำงาน" } }, 2000);
  assert.equal(read().users.first.devices.one.room, "ห้องทำงาน");
  assert.deepEqual(read().devices.one.meta, { name: "คอนโด", room: "ห้องทำงาน" });
  await claim(root, "first");
  assert.equal(read().devices.one.meta.room, "ห้องทำงาน");
  await assert.rejects(claimDevice(root, { auth: { uid: "other" }, data: { code: "AB12-CD34", house: "x" } }, 3000), reason("code_used"));
});

test("a released device does not keep the last household's names, and names cannot use up a fresh code", async () => {
  const { root, read } = database(seedClaims());
  await assert.rejects(claimDevice(root, { auth: { uid: "first" }, data: { code: "AB12-CD34", house: "x" } }, 1000), reason("bad_code"));
  assert.equal(read().claims["AB12-CD34"].used, false);
  await claim(root, "first");
  await claimDevice(root, { auth: { uid: "first" }, data: { code: "AB12-CD34", house: "คอนโด", room: "ห้องนอน" } }, 2000);
  await leaveDevice(root, { auth: { uid: "first" }, data: { deviceId: "one", action: "leave" } }, 3000);
  assert.equal(read().devices.one.meta?.name, undefined);
  assert.equal(read().devices.one.meta?.room, undefined);
});
