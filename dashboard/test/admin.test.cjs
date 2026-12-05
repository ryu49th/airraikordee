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
  const reads = [];
  const transactions = [];
  function prune(node) {
    if (node === null || typeof node !== "object") return node;
    for (const [key, value] of Object.entries(node)) {
      const kept = prune(value);
      if (kept === null || kept === undefined) delete node[key];
      else node[key] = kept;
    }
    return Object.keys(node).length ? node : null;
  }
  function write(path, value) {
    if (path.length === 0) {
      state = value;
    } else {
      const parent = path.slice(0, -1).reduce((node, segment) => node[segment] ??= {}, state);
      if (value === null) delete parent[path.at(-1)];
      else parent[path.at(-1)] = value;
    }
    state = prune(state) ?? {};
  }
  const finalizing = (changes) => Object.entries(changes)
    .some(([key, value]) => key.startsWith("admin_provision/") && value?.code);
  function ref(path, query = {}) {
    const inspect = () => {
      const value = path.reduce((node, segment) => node?.[segment], state);
      if (query.byKey) {
        const keys = Object.keys(value ?? {}).sort().slice(-query.limit);
        return Object.fromEntries(keys.map((key) => [key, value[key]]));
      }
      if (query.key) return Object.fromEntries(Object.entries(value ?? {}).filter(([, entry]) =>
        entry[query.key] >= query.min && entry[query.key] <= query.max));
      return structuredClone(value ?? null);
    };
    return {
      child: (relative) => ref([...path, ...relative.split("/")]),
      push: () => ({ key: "push" + ++pushId }),
      get: async () => {
        reads.push(path.join("/"));
        return { val: inspect };
      },
      async update(changes) {
        const failing = finalizing(changes) && !failed;
        if (failing && options.failFinalize) {
          failed = true;
          throw new Error();
        }
        for (const [key, value] of Object.entries(changes)) write([...path, ...key.split("/")], structuredClone(value));
        if (failing && options.loseResponse) {
          failed = true;
          throw new Error();
        }
      },
      set: async (value) => write(path, structuredClone(value)),
      async transaction(change) {
        transactions.push(path.join("/"));
        change(null);
        const value = change(inspect());
        if (value === undefined) return { committed: false };
        write(path, structuredClone(value));
        return { committed: true };
      },
      orderByChild: (key) => ref(path, { ...query, key }),
      startAt: (min) => ref(path, { ...query, min }),
      endAt: (max) => ref(path, { ...query, max }),
      orderByKey: () => ref(path, { ...query, byKey: true }),
      limitToLast: (limit) => ref(path, { ...query, limit }),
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
    reads,
    transactions,
    read: () => structuredClone(state),
    operation: (data, uid = "key", now = NOW, signedIn = now / 1000) =>
      mutate(root, client, { auth: { uid, token: { auth_time: signedIn } }, data }, now),
    list: (uid = "key", now = NOW, signedIn = now / 1000) =>
      snapshot(root, client, { auth: { uid, token: { auth_time: signedIn } } }, now),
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
  assert.equal(view.at, NOW);
  assert.equal(view.accounts.length, 3);
  assert.deepEqual(view.accounts.find((item) => item.uid === "a"),
    { uid: "a", email: "a@example.com", name: "อรุณ", lineId: "Ua", disabled: false, providers: [], lastSignInAt: null,
      limits: { ai: { used: 0, max: 15 }, claim: { used: 0, max: 10 }, leave: { used: 0, max: 10 } }, links: [{ deviceId: DEVICE, code: "ABCD-EFGH", claimedAt: NOW - DAY }] });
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
  const { claimId } = state.admin_claims[first.code];
  assert.match(claimId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(Object.values(state.admin_audit), [{ uid: "key", action: "provision", target: first.deviceId,
    before: { exists: false }, after: { exists: true, cap: 8, claimId }, ts: NOW }]);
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
  const { claimId } = db.read().admin_claims[code];
  assert.deepEqual((await db.list()).claims[0], { deviceId: DEVICE, code, claimId, used: false, note: "ทดสอบ", createdAt: NOW, expiresAt: NOW + 7 * DAY });
  assert.equal(Object.values(db.read().admin_audit)[0].after.claimId, claimId);
  assert.ok(!JSON.stringify(db.read().admin_audit).includes(code));
});

test("a claim code without a number of days never expires", async () => {
  const db = fixture();
  const { code } = await db.operation({ action: "createClaim", deviceId: DEVICE, note: "", days: null });
  assert.equal((await db.list()).claims[0].expiresAt, null);
  assert.equal(db.read().admin_claims[code].expiresAt, undefined);
});

test("revocation removes an unused code and refuses a used code atomically", async () => {
  const db = fixture({ claims: { "ABCD-EFGH": { deviceId: DEVICE, used: true }, "BCDE-FGHJ": { deviceId: DEVICE, used: false } } });
  await assert.rejects(db.operation({ action: "revokeClaim", deviceId: DEVICE, code: "ABCD-EFGH" }), { code: "failed-precondition" });
  await db.operation({ action: "revokeClaim", deviceId: DEVICE, code: "BCDE-FGHJ" });
  assert.equal(db.read().claims["BCDE-FGHJ"], undefined);
  assert.equal(db.read().admin_claims["BCDE-FGHJ"].reason, "revoked");
  assert.equal(db.read().claims["ABCD-EFGH"].used, true);
  const [entry] = Object.values(db.read().admin_audit);
  const { claimId } = db.read().admin_claims["BCDE-FGHJ"];
  assert.deepEqual([entry.before.claimId, entry.after.claimId], [claimId, claimId]);
  assert.ok(!JSON.stringify(entry).includes("BCDE-FGHJ"));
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

const HOUSE_NAMES = { name: "คอนโด", room: "ห้องนอน" };

function linked() {
  return fixture({
    devices: { [DEVICE]: { owner_uid: "a", members: { a: true }, telemetry: { ts: NOW }, meta: HOUSE_NAMES } },
    users: { a: { devices: { [DEVICE]: { code: "ABCD-EFGH" } }, selected_device: DEVICE }, b: { devices: { [DEVICE]: true } } },
  });
}

test("transfer verifies the successor and atomically removes both links and audits", async () => {
  const db = linked();
  const input = { action: "unlink", deviceId: DEVICE, uid: "a", confirmation: DEVICE, acknowledged: true };
  await assert.rejects(db.operation(input), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, nextUid: "key" }), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, nextUid: "b", confirmation: "" }), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, nextUid: "b", acknowledged: false }), { code: "failed-precondition" });
  assert.equal(db.read().devices[DEVICE].owner_uid, "a");
  assert.equal(db.read().admin_audit, undefined);
  await db.operation({ ...input, nextUid: "b" });
  const state = db.read();
  assert.deepEqual(state.devices[DEVICE].members, { b: true });
  assert.equal(state.devices[DEVICE].owner_uid, "b");
  assert.equal(state.users.a, undefined);
  const [audit] = Object.values(state.admin_audit);
  assert.equal(audit.before.ownerUid, "a");
  assert.deepEqual(audit.after, { memberUids: ["b"], ownerUid: "b" });
});

test("the last link needs the exact release phrase and preserves telemetry", async () => {
  const db = linked();
  await db.operation({ action: "unlink", deviceId: DEVICE, uid: "b", confirmation: DEVICE, acknowledged: true });
  assert.deepEqual(db.read().devices[DEVICE].meta, HOUSE_NAMES);
  const input = { action: "unlink", deviceId: DEVICE, uid: "a", acknowledged: true };
  await assert.rejects(db.operation({ ...input, confirmation: "Release Device" }), { code: "failed-precondition" });
  assert.equal(db.read().devices[DEVICE].owner_uid, "a");
  await db.operation({ ...input, confirmation: "release device" });
  assert.deepEqual(db.read().devices[DEVICE], { telemetry: { ts: NOW } });
});

test("unlink all requires the device-specific phrase and clears both directions", async () => {
  const db = linked();
  const input = { action: "unlinkAll", deviceId: DEVICE, acknowledged: true };
  await assert.rejects(db.operation({ ...input, confirmation: "release device" }), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, acknowledged: false, confirmation: `release ${DEVICE}` }), { code: "failed-precondition" });
  await db.operation({ ...input, confirmation: `release ${DEVICE}` });
  assert.deepEqual(db.read().devices[DEVICE], { telemetry: { ts: NOW } });
  assert.equal(db.read().users, undefined);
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
  const input = { action: "account", disabled: true, confirmation: "a@example.com" };
  await assert.rejects(db.operation({ ...input, uid: "a", confirmation: "" }), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, uid: "b" }), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, uid: "key" }), { code: "invalid-argument" });
  await assert.rejects(db.operation({ ...input, uid: "gateway" }), { code: "not-found" });
  await db.operation({ ...input, uid: "a" });
  assert.equal(db.auth.get("a").disabled, true);
  await db.operation({ ...input, uid: "a", disabled: false });
  assert.equal(db.auth.get("a").disabled, false);
  assert.deepEqual(Object.values(db.read().admin_audit).map(({ before, after }) => [before.disabled, after.disabled]),
    [[false, true], [true, false]]);
});

const gateway = (db, id) => db.auth.set("gw-" + id, { uid: "gw-" + id, email: `device-${id}@devices.airraikordee.example`, disabled: false });

test("every device is protected from disable and reset unless listed as a test device", async () => {
  const real = "airraikordee-02";
  const spare = "airraikordee-90";
  const db = fixture({ admin_config: { test_devices: { [spare]: true, [DEVICE]: true } },
    devices: { [real]: { health: { pending_rows: 0 } } } });
  for (const id of [real, spare]) gateway(db, id);
  gateway(db, "airraikordee-03");
  for (const deviceId of [DEVICE, real, "airraikordee-03"]) {
    const confirmed = { deviceId, confirmation: deviceId, acknowledged: true };
    await assert.rejects(db.operation({ action: "deviceAuth", disabled: true, ...confirmed }), { code: "failed-precondition" });
    await assert.rejects(db.operation({ action: "deviceReset", ...confirmed }), { code: "failed-precondition" });
  }
  assert.equal(db.read().admin_audit, undefined);
  const input = { action: "deviceAuth", deviceId: spare, disabled: true };
  await assert.rejects(db.operation({ ...input, confirmation: spare }), { code: "failed-precondition" });
  await assert.rejects(db.operation({ ...input, confirmation: "invalid", acknowledged: true }), { code: "failed-precondition" });
  await db.operation({ ...input, confirmation: spare, acknowledged: true });
  assert.equal(db.auth.get("gw-" + spare).disabled, true);
  await db.operation({ action: "deviceAuth", deviceId: real, disabled: false });
});

test("a device issued here stays resettable only until it reports or gains a user", async () => {
  const db = fixture();
  const { deviceId, code } = await db.operation({ action: "provision", requestId: randomUUID() });
  const guarded = async () => (await db.list()).devices.find((item) => item.id === deviceId).protected;
  const reset = { action: "deviceReset", deviceId, confirmation: deviceId, acknowledged: true };
  assert.equal(await guarded(), false);
  await db.operation(reset);
  await claimDevice(db.root, { auth: { uid: "a" }, data: { code } }, NOW);
  assert.equal(await guarded(), true);
  await assert.rejects(db.operation(reset), { code: "failed-precondition" });
});

test("credential reset enforces the warning and never writes the replacement to database or audit", async () => {
  const spare = "airraikordee-90";
  const db = fixture({ admin_config: { test_devices: { [spare]: true } } });
  gateway(db, spare);
  const input = { action: "deviceReset", deviceId: spare, confirmation: spare };
  await assert.rejects(db.operation(input), { code: "failed-precondition" });
  const result = await db.operation({ ...input, acknowledged: true });
  assert.equal(db.auth.get("gw-" + spare).password, result.password);
  assert.ok(!JSON.stringify(db.read()).includes(result.password));
  assert.equal(Object.values(db.read().admin_audit)[0].after.credentialChanged, true);
});

test("a failed unlink write leaves ownership and links unchanged", async () => {
  const db = linked();
  const update = db.root.update;
  db.root.update = async () => { throw new Error(); };
  const before = db.read();
  await assert.rejects(db.operation({ action: "unlink", deviceId: DEVICE, uid: "a", nextUid: "b",
    confirmation: DEVICE, acknowledged: true }), { code: "unavailable" });
  db.root.update = update;
  assert.deepEqual(db.read().devices, before.devices);
  assert.deepEqual(db.read().users, before.users);
});

test("admin work never reads a whole device or its history and never locks the database root", async () => {
  const db = linked();
  await db.list();
  const { code } = await db.operation({ action: "createClaim", deviceId: DEVICE, note: "", days: 1 });
  await db.operation({ action: "revokeClaim", deviceId: DEVICE, code });
  await db.operation({ action: "cap", deviceId: DEVICE, cap: 4 });
  await db.operation({ action: "provision", requestId: randomUUID() });
  await db.operation({ action: "unlinkAll", deviceId: DEVICE, confirmation: `release ${DEVICE}`, acknowledged: true });
  await expireClaims(db.root, NOW + 2 * DAY);
  assert.deepEqual(db.transactions.filter((path) => ["", "devices", `devices/${DEVICE}`, "users", "claims"].includes(path)), []);
  assert.deepEqual(db.reads.filter((path) => path === "" || path === "devices" || /^devices\/[^/]+(\/(history|telemetry))?$/.test(path)), []);
});

const TODAY = "2026-12-05";

test("account limits are shown and reset with the previous value audited", async () => {
  const db = fixture({ users: { a: { line: { userId: "Ua" } } }, aiUse: { Ua: { [TODAY]: 15 }, Ub: { [TODAY]: 2 } },
    device_account_limits: { a: { claim: { started: NOW - 1000, count: 10 }, leave: { started: NOW - 90_000, count: 3 } } } });
  const limits = async () => (await db.list()).accounts.find((item) => item.uid === "a").limits;
  assert.deepEqual(await limits(), { ai: { used: 15, max: 15 }, claim: { used: 10, max: 10 }, leave: { used: 0, max: 10 } });
  const input = { action: "resetUserLimit", uid: "a" };
  await assert.rejects(db.operation({ ...input, limit: "ai" }, "b"), { code: "permission-denied" });
  await assert.rejects(db.operation({ ...input, limit: "signup" }), { code: "invalid-argument" });
  await assert.rejects(db.operation({ ...input, uid: "b", limit: "ai" }), { code: "failed-precondition" });
  await db.operation({ ...input, limit: "ai" });
  await db.operation({ ...input, limit: "claim" });
  assert.deepEqual(await limits(), { ai: { used: 0, max: 15 }, claim: { used: 0, max: 10 }, leave: { used: 0, max: 10 } });
  assert.deepEqual(db.read().aiUse, { Ub: { [TODAY]: 2 } });
  assert.deepEqual(Object.values(db.read().admin_audit).map((row) => row.before),
    [{ limit: "ai", value: { [TODAY]: 15 } }, { limit: "claim", value: { started: NOW - 1000, count: 10 } }]);
});

test("project counters and settings need an admin and the typed phrase, and audit the previous value", async () => {
  const db = fixture({ ops: { linePush: { count: { "2026-12": 120, "2026-11": 9 } }, ai: { count: { [TODAY]: 40 }, dailyCap: 100 } } });
  assert.deepEqual((await db.list()).budgets, {
    ai: { period: TODAY, count: 40, enabled: true, cap: 100, configured: true },
    line: { period: "2026-12", count: 120, enabled: true, cap: 250, configured: true, daily: { period: TODAY, count: 0, cap: 50 } },
  });
  for (const budget of ["ai", "line"]) {
    const reset = { action: "resetBudget", budget, confirmation: `reset ${budget}` };
    const change = { action: "setBudget", budget, enabled: false, cap: 50, confirmation: `set ${budget}` };
    for (const input of [reset, change]) {
      await assert.rejects(db.operation(input, "b"), { code: "permission-denied" });
      await assert.rejects(db.operation({ ...input, confirmation: "yes" }), { code: "failed-precondition" });
    }
    await assert.rejects(db.operation({ ...change, cap: -1 }), { code: "invalid-argument" });
    await db.operation(reset);
    await db.operation(change);
  }
  assert.deepEqual(db.read().ops, { linePush: { count: { "2026-11": 9 }, enabled: false, monthlyCap: 50 },
    ai: { dailyCap: 50, enabled: false } });
  assert.deepEqual(Object.values(db.read().admin_audit).map((row) => row.before), [
    { period: TODAY, value: 40 }, { enabled: "unset", cap: 100 },
    { period: "2026-12", value: 120 }, { enabled: "unset", cap: "unset" },
  ]);
});

test("budget switches require an admin and audit the applied state without a typed phrase", async () => {
  const db = fixture({ ops: { linePush: { dailyCap: 20, dayCount: { [TODAY]: 7 } } } });
  for (const budget of ["line", "ai"]) {
    const toggle = { action: "toggleBudget", budget, enabled: false };
    await assert.rejects(db.operation(toggle, "b"), { code: "permission-denied" });
    await assert.rejects(db.operation({ ...toggle, enabled: "false" }), { code: "invalid-argument" });
    await db.operation(toggle);
    await db.operation({ ...toggle, enabled: true });
  }
  assert.deepEqual(Object.values(db.read().admin_audit).map(({ uid, before, after }) => ({ uid, before, after })), [
    { uid: "key", before: { enabled: true }, after: { enabled: false } },
    { uid: "key", before: { enabled: false }, after: { enabled: true } },
    { uid: "key", before: { enabled: true }, after: { enabled: false } },
    { uid: "key", before: { enabled: false }, after: { enabled: true } },
  ]);
  const set = { action: "setBudget", budget: "line", cap: 220, dailyCap: 0 };
  await assert.rejects(db.operation({ ...set, dailyCap: -1 }), { code: "invalid-argument" });
  await db.operation(set);
  const { line } = (await db.list()).budgets;
  assert.equal(line.enabled, true);
  assert.equal(line.cap, 220);
  assert.deepEqual(line.daily, { period: TODAY, count: 7, cap: 0 });
  assert.deepEqual(Object.values(db.read().admin_audit).at(-1).before, { cap: "unset", dailyCap: 20 });
});

const SHARED_END = Date.UTC(2026, 11, 8, 16, 59, 59);
const sharedSeed = { admin_users: { key: true, team: true }, admin_shared_accounts: { team: { expiresAt: SHARED_END } } };
const withTeam = (seed = sharedSeed) => {
  const db = fixture(seed);
  db.auth.set("team", { uid: "team", email: "team-admin@airraikordee.example", disabled: false });
  return db;
};
const cap = (by) => ({ action: "cap", deviceId: DEVICE, cap: 8, ...(by === undefined ? {} : { by }) });

test("a non-admin is denied even when it knows the shared account name", async () => {
  const db = withTeam();
  await assert.rejects(db.list("b"), { code: "permission-denied" });
  await assert.rejects(db.operation(cap("Cho"), "b"), { code: "permission-denied" });
  await assert.rejects(db.operation(cap("Cho"), "a"), { code: "permission-denied" });
});

test("the shared admin is allowed before expiry and its entries carry the session name", async () => {
  const db = withTeam();
  const view = await db.list("team");
  assert.deepEqual(view.me, { shared: true, expiresAt: SHARED_END });
  assert.deepEqual(await db.operation(cap("  Cho  "), "team"), { ok: true });
  const [entry] = Object.values(db.read().admin_audit);
  assert.equal(entry.uid, "team");
  assert.equal(entry.by, "Cho");
  assert.equal(entry.shared, true);
  const after = await db.list("key");
  assert.deepEqual(after.me, { shared: false, expiresAt: null });
  assert.deepEqual(after.audit.map(({ by, who, action, shared }) => ({ by, who, action, shared })),
    [{ by: "Cho", who: "team-admin@airraikordee.example", action: "cap", shared: true }]);
});

test("the shared admin must give a valid name and cannot manage admin accounts", async () => {
  const db = withTeam();
  await assert.rejects(db.operation(cap(), "team"), { code: "failed-precondition" });
  await assert.rejects(db.operation(cap("   "), "team"), { code: "invalid-argument" });
  await assert.rejects(db.operation(cap("x".repeat(41)), "team"), { code: "invalid-argument" });
  await assert.rejects(db.operation(cap("a\u0000b"), "team"), { code: "invalid-argument" });
  await assert.rejects(db.operation({ action: "account", uid: "key", disabled: true, confirmation: "key@example.com", by: "Lee" }, "team"),
    { code: "permission-denied" });
  assert.equal(db.auth.get("key").disabled, false);
  assert.equal(db.read().admin_audit, undefined);
});

test("the shared admin expires at its own flag and only that account is affected", async () => {
  const db = withTeam();
  const late = SHARED_END + 1;
  await assert.rejects(db.operation(cap("Cho"), "team", late), { code: "permission-denied" });
  await assert.rejects(db.list("team", late), { code: "permission-denied" });
  assert.deepEqual(await db.operation(cap("Farn"), "key", late), { ok: true });
  assert.equal((await db.list("key", late)).me.shared, false);
});

test("extending the flag restores access and a missing or invalid flag denies the shared account", async () => {
  const db = withTeam();
  const late = SHARED_END + 1;
  await db.root.child("admin_shared_accounts/team/expiresAt").set(late + 3_600_000);
  assert.deepEqual(await db.operation(cap("Cho"), "team", late), { ok: true });
  for (const flag of [{ team: {} }, { team: { expiresAt: "9999999999999" } }, { team: true }]) {
    const broken = withTeam({ admin_users: { key: true, team: true }, admin_shared_accounts: flag });
    await assert.rejects(broken.list("team"), { code: "permission-denied" });
  }
  const unlisted = withTeam({ admin_users: { key: true, team: true } });
  await assert.rejects(unlisted.list("team"), { code: "permission-denied" });
});

test("a disabled shared account and a session older than 12 hours are refused", async () => {
  const db = withTeam();
  await assert.rejects(db.list("key", NOW, NOW / 1000 - 12 * 3600), { code: "unauthenticated" });
  assert.ok(await db.list("key", NOW, NOW / 1000 - 12 * 3600 + 1));
  await assert.rejects(db.operation(cap("Cho"), "team", NOW, NOW / 1000 - 13 * 3600), { code: "unauthenticated" });
  db.auth.get("team").disabled = true;
  await assert.rejects(db.list("team"), { code: "permission-denied" });
});
