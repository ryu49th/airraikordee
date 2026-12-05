const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const test = require("node:test");
const { mutate, snapshot, expireClaims } = require("../functions/admin");
const { claimDevice } = require("../functions/device-accounts");

const NOW = Date.UTC(2026, 11, 5);
const DAY = 86_400_000;
const DEVICE = "airraikordee-01";

function fixture(seed = {}, options = {}) {
  let state = structuredClone({
    admin_users: { key: true },
    devices: { [DEVICE]: { health: { last_upload_ts: Math.floor((NOW - 5000) / 1000) } } },
    ...seed,
  });
  let pushId = 0;
  let failed = false;
  const auth = new Map([
    ["key", { uid: "key", email: "key@example.com", disabled: false }],
    ["a", { uid: "a", displayName: "อรุณ", email: "a@example.com", disabled: false }],
    ["b", { uid: "b", email: "b@example.com", disabled: false }],
    ["gateway", { uid: "gateway", email: `device-${DEVICE}@devices.airraikordee.example`, disabled: false }],
  ]);
  const authError = (code) => Object.assign(new Error(), { code: "auth/" + code });
  function write(path, value) {
    if (path.length === 0) {
      state = value;
      return;
    }
    const parent = path.slice(0, -1).reduce((node, segment) => node[segment] ??= {}, state);
    if (value === null) delete parent[path.at(-1)];
    else parent[path.at(-1)] = value;
  }
  function ref(path, query = {}) {
    const inspect = () => {
      const value = path.reduce((node, segment) => node?.[segment], state);
      if (query.key) return Object.fromEntries(Object.entries(value ?? {}).filter(([, entry]) =>
        entry[query.key] >= query.min && entry[query.key] <= query.max));
      return structuredClone(value ?? null);
    };
    return {
      child: (relative) => ref([...path, ...relative.split("/")]),
      push: () => ({ key: "push" + ++pushId }),
      get: async () => ({ val: inspect }),
      set: async (value) => write(path, structuredClone(value)),
      async transaction(change) {
        change(null);
        const value = change(inspect());
        if (value === undefined) return { committed: false };
        const finalizing = !path.length && Object.values(value.admin_provision || {}).some((receipt) => receipt.code);
        if (finalizing && options.failFinalize && !failed) {
          failed = true;
          throw new Error();
        }
        write(path, value);
        if (finalizing && options.loseResponse && !failed) {
          failed = true;
          throw new Error();
        }
        return { committed: true };
      },
      orderByChild: (key) => ref(path, { ...query, key }),
      startAt: (min) => ref(path, { ...query, min }),
      endAt: (max) => ref(path, { ...query, max }),
    };
  }
  const client = {
    async getUser(uid) {
      if (!auth.has(uid)) throw authError("user-not-found");
      return structuredClone(auth.get(uid));
    },
    async getUserByEmail(email) {
      for (const record of auth.values()) if (record.email === email) return structuredClone(record);
      throw authError("user-not-found");
    },
    async listUsers(_, token) {
      const records = [...auth.values()];
      return token ? { users: structuredClone(records.slice(2)) } : { users: structuredClone(records.slice(0, 2)), pageToken: "next" };
    },
    async createUser({ uid, email, password }) {
      if (auth.has(uid)) throw authError("uid-already-exists");
      if ([...auth.values()].some((item) => item.email === email)) throw authError("email-already-exists");
      auth.set(uid, { uid, email, disabled: false, password });
      if (options.failCreate && !failed) {
        failed = true;
        throw authError("internal-error");
      }
    },
    async updateUser(uid, changes) { auth.set(uid, { ...await this.getUser(uid), ...changes }); },
    async deleteUser(uid) { auth.delete(uid); },
  };
  const root = ref([]);
  return {
    auth,
    root,
    read: () => structuredClone(state),
    operation: (data, uid = "key", now = NOW) => mutate(root, client, { auth: { uid }, data }, now),
    list: (uid = "key") => snapshot(root, client, { auth: { uid } }, NOW),
    anonymous: () => snapshot(root, client, {}, NOW),
  };
}

test("access requires an active allowlisted token UID", async () => {
  const db = fixture({ admin_users: { key: true, a: "true", gateway: true } });
  await assert.rejects(db.anonymous(), { code: "unauthenticated" });
  await assert.rejects(db.list("a"), { code: "permission-denied" });
  await assert.rejects(db.list("gateway"), { code: "permission-denied" });
  await assert.rejects(db.operation({ action: "provision", requestId: randomUUID(), uid: "key" }, "b"), { code: "permission-denied" });
  db.auth.get("key").disabled = true;
  await assert.rejects(db.list(), { code: "permission-denied" });
  assert.equal(db.read().admin_audit, undefined);
});

test("per-UID limits apply to invalid writes and reset after the window", async () => {
  const db = fixture({ admin_users: { key: true, a: true } });
  for (let index = 0; index < 20; index++) await assert.rejects(db.operation({ action: "unknown" }), { code: "invalid-argument" });
  await assert.rejects(db.operation({ action: "cap", deviceId: DEVICE, cap: 8 }), { code: "resource-exhausted" });
  assert.deepEqual(await db.operation({ action: "cap", deviceId: DEVICE, cap: 8 }, "a"), { ok: true });
  assert.deepEqual(await db.operation({ action: "cap", deviceId: DEVICE, cap: 8 }, "key", NOW + 60_000), { ok: true });
});

test("inventory joins paginated Auth, reverse and forward links, codes, and latest gateway signal", async () => {
  const db = fixture({
    devices: {
      [DEVICE]: { members: { b: { name: "บัว", joinedTs: Math.floor(NOW / 1000) } },
        health: { last_upload_ts: Math.floor(NOW / 1000) - 2 }, telemetry: { node1: { latest: { ts: NOW } } } },
    },
    users: { a: { line: { userId: "Ua" }, devices: { [DEVICE]: { code: "ABCD-EFGH", claimedAt: NOW - DAY } } } },
    claims: { "ABCD-EFGH": { deviceId: DEVICE, used: true } },
  });
  const view = await db.list();
  assert.deepEqual(view.devices, [{ id: DEVICE, protected: true, lastSeen: NOW, disabled: false, ownerUid: null, memberUids: ["b", "a"], cap: 8 }]);
  assert.equal(view.accounts.length, 3);
  assert.deepEqual(view.accounts.find((item) => item.uid === "a"),
    { uid: "a", email: "a@example.com", name: "อรุณ", lineId: "Ua", disabled: false, links: [{ deviceId: DEVICE, code: "ABCD-EFGH", claimedAt: NOW - DAY }] });
  const member = view.accounts.find((item) => item.uid === "b");
  assert.equal(member.name, "บัว");
  assert.equal(member.links[0].claimedAt, NOW);
  assert.equal(view.claims[0].used, true);
});

test("provision returns the credential once and records the correct shape and audit", async () => {
  const db = fixture();
  const input = { action: "provision", requestId: randomUUID() };
  const first = await db.operation(input);
  assert.equal(first.deviceId, "airraikordee-02");
  assert.match(first.code, /^[2-9A-HJ-KM-NP-Z]{4}-[2-9A-HJ-KM-NP-Z]{4}$/);
  assert.ok(first.password.length >= 40);
  assert.equal([...db.auth.values()].find((item) => item.email.startsWith("device-airraikordee-02@")).password, first.password);
  const state = db.read();
  assert.deepEqual(state.claims[first.code], { deviceId: first.deviceId, used: false });
  assert.ok(!JSON.stringify(state).includes(first.password));
  assert.deepEqual(Object.values(state.admin_audit), [{ uid: "key", action: "provision", target: first.deviceId,
    before: { exists: false }, after: { exists: true, cap: 8 }, ts: NOW }]);
  assert.deepEqual(await db.operation(input), { deviceId: first.deviceId, code: first.code });
  assert.equal(Object.keys(db.read().admin_audit).length, 1);
});

test("provision rolls back after Auth creates the account but its response fails", async () => {
  const db = fixture({}, { failCreate: true });
  const input = { action: "provision", requestId: randomUUID() };
  await assert.rejects(db.operation(input), { code: "unavailable" });
  assert.equal(db.auth.size, 4);
  assert.equal(db.read().devices["airraikordee-02"], undefined);
  assert.equal(db.read().claims, undefined);
  assert.equal(db.read().admin_audit, undefined);
  assert.equal((await db.operation(input)).deviceId, "airraikordee-02");
});

test("provision rolls back if the atomic database write fails", async () => {
  const db = fixture({}, { failFinalize: true });
  const input = { action: "provision", requestId: randomUUID() };
  await assert.rejects(db.operation(input), { code: "unavailable" });
  assert.equal(db.auth.size, 4);
  const state = db.read();
  assert.equal(state.devices["airraikordee-02"], undefined);
  assert.equal(state.claims, undefined);
  assert.equal(state.admin_audit, undefined);
  assert.equal((await db.operation(input)).deviceId, "airraikordee-02");
});

test("a lost database response preserves the committed result and never returns the credential", async () => {
  const db = fixture({}, { loseResponse: true });
  const input = { action: "provision", requestId: randomUUID() };
  const recovered = await db.operation(input);
  assert.equal(recovered.password, undefined);
  assert.deepEqual(await db.operation(input), recovered);
  assert.equal(db.auth.size, 5);
  assert.equal(Object.keys(db.read().claims).length, 1);
});

test("recovery of an expired reservation with a matching Auth record does not rotate or disclose its credential", async () => {
  const requestId = randomUUID();
  const deviceId = "airraikordee-02";
  const db = fixture({ admin_provision: { [requestId]: { uid: "key", token: "expired", leaseUntil: NOW - 1000, deviceId } }, admin_sequence: 2 });
  const authUid = "ard-" + requestId;
  db.auth.set(authUid, { uid: authUid, email: `device-${deviceId}@devices.airraikordee.example`, disabled: false, password: "emulator-recovery" });
  const result = await db.operation({ action: "provision", requestId });
  assert.equal(result.deviceId, deviceId);
  assert.equal(result.password, undefined);
  assert.equal(db.auth.get(authUid).password, "emulator-recovery");
  assert.deepEqual(db.read().claims[result.code], { deviceId, used: false });
});

test("parallel provisioning deduplicates requests and skips existing Auth addresses", async () => {
  const db = fixture();
  db.auth.set("old", { uid: "old", email: "device-airraikordee-02@devices.airraikordee.example", disabled: false });
  const input = { action: "provision", requestId: randomUUID() };
  const parallel = await Promise.allSettled([db.operation(input), db.operation(input), db.operation({ ...input, requestId: randomUUID() })]);
  assert.equal(parallel.filter((result) => result.status === "fulfilled").length, 2);
  assert.equal(parallel.find((result) => result.status === "rejected").reason.code, "aborted");
  assert.deepEqual(Object.values(db.read().claims).map((claim) => claim.deviceId).sort(), ["airraikordee-03", "airraikordee-04"]);
});

test("claim creation validates input and keeps expiry and notes outside the claim", async () => {
  const db = fixture();
  await assert.rejects(db.operation({ action: "createClaim", deviceId: DEVICE, note: "", days: 0 }), { code: "invalid-argument" });
  await assert.rejects(db.operation({ action: "createClaim", deviceId: "..", note: "", days: 7 }), { code: "invalid-argument" });
  await assert.rejects(db.operation({ action: "createClaim", deviceId: "absent", note: "", days: 7 }), { code: "not-found" });
  const { code } = await db.operation({ action: "createClaim", deviceId: DEVICE, note: "  ทดสอบ  ", days: 7 });
  assert.deepEqual(db.read().claims[code], { deviceId: DEVICE, used: false });
  assert.deepEqual((await db.list()).claims[0], { deviceId: DEVICE, code, used: false, note: "ทดสอบ", createdAt: NOW, expiresAt: NOW + 7 * DAY });
  assert.ok(!JSON.stringify(db.read().admin_audit).includes(code));
});

test("revocation removes an unused code and refuses a used code atomically", async () => {
  const db = fixture({ claims: { "ABCD-EFGH": { deviceId: DEVICE, used: true }, "BCDE-FGHJ": { deviceId: DEVICE, used: false } } });
  await assert.rejects(db.operation({ action: "revokeClaim", deviceId: DEVICE, code: "ABCD-EFGH" }), { code: "failed-precondition" });
  await db.operation({ action: "revokeClaim", deviceId: DEVICE, code: "BCDE-FGHJ" });
  assert.equal(db.read().claims["BCDE-FGHJ"], undefined);
  assert.equal(db.read().admin_claims["BCDE-FGHJ"].reason, "revoked");
  assert.equal(db.read().claims["ABCD-EFGH"].used, true);
  assert.equal(Object.keys(db.read().admin_audit).length, 1);
});

test("claim callable refuses expiry and cap, and scheduled expiry preserves redeemed codes", async () => {
  const db = fixture();
  const input = { action: "createClaim", deviceId: DEVICE, note: "", days: 1 };
  const [{ code: used }, { code: unused }] = await Promise.all([db.operation(input), db.operation(input)]);
  await db.operation({ action: "cap", deviceId: DEVICE, cap: 1 });
  const claim = (uid, code, now = NOW) => claimDevice(db.root, { auth: { uid }, data: { code } }, now);
  await claim("a", used);
  await assert.rejects(claim("b", unused), { details: { reason: "device_full" } });
  await assert.rejects(claim("b", unused, NOW + DAY), { details: { reason: "code_expired" } });
  assert.equal(await expireClaims(db.root, NOW + DAY), 1);
  assert.equal(db.read().claims[unused], undefined);
  assert.equal(db.read().claims[used].used, true);
  assert.equal((await db.list()).accounts.find((item) => item.uid === "a").links[0].claimedAt, NOW);
});

function linked() {
  return fixture({
    devices: { [DEVICE]: { owner_uid: "a", members: { a: true }, telemetry: { ts: NOW } } },
    users: { a: { devices: { [DEVICE]: { code: "ABCD-EFGH" } }, selected_device: DEVICE }, b: { devices: { [DEVICE]: true } } },
  });
}

test("transfer verifies the successor and atomically removes both links and audits", async () => {
  const db = linked();
  const input = { action: "unlink", deviceId: DEVICE, uid: "a" };
  await assert.rejects(db.operation(input), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, nextUid: "key" }), { code: "failed-precondition" });
  assert.equal(db.read().devices[DEVICE].owner_uid, "a");
  assert.equal(db.read().admin_audit, undefined);
  await db.operation({ ...input, nextUid: "b" });
  const state = db.read();
  assert.deepEqual(state.devices[DEVICE].members, { b: true });
  assert.equal(state.devices[DEVICE].owner_uid, "b");
  assert.deepEqual(state.users.a, { devices: {} });
  const [audit] = Object.values(state.admin_audit);
  assert.equal(audit.before.ownerUid, "a");
  assert.deepEqual(audit.after, { memberUids: ["b"], ownerUid: "b" });
});

test("the last link needs the exact release phrase and preserves telemetry", async () => {
  const db = linked();
  await db.operation({ action: "unlink", deviceId: DEVICE, uid: "b" });
  const input = { action: "unlink", deviceId: DEVICE, uid: "a" };
  await assert.rejects(db.operation({ ...input, confirmation: "Release Device" }), { code: "failed-precondition" });
  assert.equal(db.read().devices[DEVICE].owner_uid, "a");
  await db.operation({ ...input, confirmation: "release device" });
  assert.deepEqual(db.read().devices[DEVICE], { telemetry: { ts: NOW } });
});

test("unlink all requires the device-specific phrase and clears both directions", async () => {
  const db = linked();
  const input = { action: "unlinkAll", deviceId: DEVICE };
  await assert.rejects(db.operation({ ...input, confirmation: "release device" }), { code: "failed-precondition" });
  await db.operation({ ...input, confirmation: `release ${DEVICE}` });
  assert.deepEqual(db.read().devices[DEVICE], { telemetry: { ts: NOW } });
  assert.deepEqual(db.read().users, { a: { devices: {} }, b: { devices: {} } });
  assert.equal(Object.values(db.read().admin_audit)[0].action, "unlinkAll");
});

test("cap cannot be lower than occupancy and invalid device keys are rejected", async () => {
  const db = linked();
  const input = { action: "cap", deviceId: DEVICE };
  await assert.rejects(db.operation({ ...input, cap: 1 }), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, cap: 2.5 }), { code: "invalid-argument" });
  await db.operation({ ...input, cap: 4 });
  assert.equal((await db.list()).devices[0].cap, 4);
});

test("account status changes are audited and refuse self or a gateway account", async () => {
  const db = fixture();
  const input = { action: "account", disabled: true };
  await assert.rejects(db.operation({ ...input, uid: "key" }), { code: "invalid-argument" });
  await assert.rejects(db.operation({ ...input, uid: "gateway" }), { code: "not-found" });
  await db.operation({ ...input, uid: "a" });
  assert.equal(db.auth.get("a").disabled, true);
  await db.operation({ ...input, uid: "a", disabled: false });
  assert.equal(db.auth.get("a").disabled, false);
  assert.deepEqual(Object.values(db.read().admin_audit).map(({ before, after }) => [before.disabled, after.disabled]),
    [[false, true], [true, false]]);
});

test("protected built-in and configured devices require their exact ID and warning acknowledgement", async () => {
  const second = "airraikordee-02";
  const db = fixture({ admin_config: { protected: { [second]: true } } });
  db.auth.set("gw2", { uid: "gw2", email: `device-${second}@devices.airraikordee.example`, disabled: false });
  for (const deviceId of [DEVICE, second]) {
    const input = { action: "deviceAuth", deviceId, disabled: true };
    await assert.rejects(db.operation({ ...input, confirmation: deviceId }), { code: "failed-precondition" });
    await assert.rejects(db.operation({ ...input, confirmation: "invalid", acknowledged: true }), { code: "failed-precondition" });
    await db.operation({ ...input, confirmation: deviceId, acknowledged: true });
  }
  assert.deepEqual((await db.list()).devices.map(({ protected: guarded, disabled }) => [guarded, disabled]), [[true, true], [true, true]]);
});

test("credential reset enforces the warning and never writes the replacement to database or audit", async () => {
  const db = fixture();
  const input = { action: "deviceReset", deviceId: DEVICE, confirmation: DEVICE };
  await assert.rejects(db.operation(input), { code: "failed-precondition" });
  const result = await db.operation({ ...input, acknowledged: true });
  assert.equal(db.auth.get("gateway").password, result.password);
  assert.ok(!JSON.stringify(db.read()).includes(result.password));
  assert.equal(Object.values(db.read().admin_audit)[0].after.credentialChanged, true);
});
