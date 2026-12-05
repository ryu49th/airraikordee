const { DEFAULT_CAP, DEFAULT_DAILY_CAP } = require("./push-budget");
const { AsyncLocalStorage } = require("node:async_hooks");
const { createHash, randomBytes, randomInt, randomUUID } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { changeAccount, membersOf, memberCap, validKey, RATE_WINDOW_MS, RATE_MAX } = require("./device-accounts");

const DAY = 86_400_000;
const LEASE = 180_000;
const CODE_PATTERN = /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/;
const REQUEST_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DEVICE_EMAIL = /^device-(.+)@devices\.airraikordee\.example$/i;
const BUILT_IN_DEVICE = "airraikordee-01";
const SESSION_MS = 12 * 3_600_000;
const SHARED_EMAIL = "team-admin@airraikordee.example";
const SHARED_NODE = "admin_shared_accounts";
const AUDIT_VIEW = 100;
const AI_PER_USER = 15;
const AI_BUDGET_PATH = "ops/ai";
const BUDGETS = {
  ai: { root: AI_BUDGET_PATH, capKey: "dailyCap", defaultCap: 200, period: (now) => bangkok(now).slice(0, 10) },
  line: { root: "ops/linePush", capKey: "monthlyCap", defaultCap: DEFAULT_CAP, period: (now) => bangkok(now).slice(0, 7) },
};
const USER_LIMITS = ["ai", "claim", "leave"];
const DEVICE_FIELDS = ["created_ts", "owner_uid", "members", "health", "config",
  "telemetry/node1/latest/ts", "telemetry/node2/latest/ts"];
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const actor = new AsyncLocalStorage();
const bangkok = (now) => new Date(now + 7 * 3_600_000).toISOString();
const entries = (value) => Object.entries(value || {});
const deviceEmail = (id) => `device-${id}@devices.airraikordee.example`;
const error = (code, message) => new HttpsError(code, message);
const invalid = () => error("invalid-argument", "ตรวจสอบข้อมูลแล้วลองใหม่");
const missing = () => error("not-found", "ไม่พบรายการนี้");
const retry = () => error("aborted", "รายการกำลังดำเนินการ ลองใหม่อีกครั้ง");
const unavailable = () => error("unavailable", "ระบบขัดข้อง ลองใหม่อีกครั้ง");

// check the team email too in case its expiry record is missing
async function authorize(root, auth, request, kind, now) {
  const uid = request.auth?.uid;
  if (!uid) throw error("unauthenticated", "กรุณาเข้าสู่ระบบ");
  const signedIn = request.auth.token?.auth_time;
  if (typeof signedIn !== "number" || !Number.isFinite(signedIn) || now - signedIn * 1000 >= SESSION_MS) {
    throw error("unauthenticated", "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
  }
  if (!validKey(uid) || (await root.child(`admin_users/${uid}`).get()).val() !== true) {
    throw error("permission-denied", "บัญชีนี้ไม่มีสิทธิ์เข้าถึง");
  }
  let record;
  try {
    record = await auth.getUser(uid);
  } catch (failure) {
    if (failure.code === "auth/user-not-found") throw error("permission-denied", "บัญชีนี้ไม่มีสิทธิ์เข้าถึง");
    throw unavailable();
  }
  if (record.disabled || DEVICE_EMAIL.test(record.email ?? "")) {
    throw error("permission-denied", "บัญชีนี้ไม่มีสิทธิ์เข้าถึง");
  }
  const listed = (await root.child(`${SHARED_NODE}/${uid}`).get()).val();
  const shared = listed !== null && listed !== undefined || record.email === SHARED_EMAIL;
  const expiresAt = shared ? listed?.expiresAt : null;
  if (shared && !(typeof expiresAt === "number" && Number.isFinite(expiresAt) && now < expiresAt)) {
    throw error("permission-denied", "บัญชีกลางนี้หมดอายุแล้ว");
  }
  const limited = await root.child(`admin_limits/${uid}/${kind}`).transaction((current) => {
    if (!current || now - current.started >= 60_000) return { started: now, count: 1 };
    if (current.count >= (kind === "read" ? 60 : 20)) return;
    return { ...current, count: current.count + 1 };
  });
  if (!limited.committed) throw error("resource-exhausted", "ทำรายการบ่อยเกินไป ลองใหม่ในอีกสักครู่");
  return { uid, shared, expiresAt: shared ? expiresAt : null };
}

function cleanName(value) {
  if (value === undefined || value === null) return null;
  const name = typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (!name || [...name].length > 40 || /[\p{C}]/u.test(name)) throw invalid();
  return name;
}

function timestamp(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value < 1e12 ? value * 1000 : value;
}

function lastSeen(device) {
  const health = device?.health;
  const times = [health?.ts, health?.last_upload_ts, health?.node1_last_seen, health?.node2_last_seen];
  for (const [, node] of entries(device?.telemetry)) times.push(node?.latest?.ts);
  return Math.max(0, ...times.map(timestamp)) || null;
}

function deviceIds(state) {
  const ids = new Set(Object.keys(state.admin_devices || {}));
  for (const [, user] of entries(state.users)) {
    for (const [id] of entries(user.devices)) ids.add(id);
  }
  for (const [, claim] of entries(state.claims)) ids.add(claim.deviceId);
  return new Set([...ids].filter(validKey));
}

const read = async (root, path) => (await root.child(path).get()).val();

async function readAll(root, paths) {
  const values = await Promise.all(paths.map((path) => read(root, path)));
  return Object.fromEntries(paths.map((path, index) => [path, values[index]]));
}

// read fields separately to avoid downloading the whole sensor history
async function readDevice(root, id) {
  const values = await Promise.all(DEVICE_FIELDS.map((field) => read(root, `devices/${id}/${field}`)));
  const device = {};
  DEVICE_FIELDS.forEach((field, index) => {
    if (values[index] === null || values[index] === undefined) return;
    const keys = field.split("/");
    const parent = keys.slice(0, -1).reduce((node, key) => node[key] ??= {}, device);
    parent[keys.at(-1)] = values[index];
  });
  return Object.keys(device).length ? device : null;
}

async function deviceState(root, id) {
  const [device, users, claims, adminDevice, test] = await Promise.all([readDevice(root, id), read(root, "users"),
    read(root, "claims"), read(root, `admin_devices/${id}`), read(root, `admin_config/test_devices/${id}`)]);
  return { devices: device ? { [id]: device } : {}, users: users ?? {}, claims: claims ?? {},
    admin_devices: adminDevice ? { [id]: adminDevice } : {}, admin_config: { test_devices: { [id]: test } } };
}

// Protected unless listed as a test device, or issued here and never used since.
function protectedDevice(state, id) {
  if (id === BUILT_IN_DEVICE) return true;
  if (state.admin_config?.test_devices?.[id] === true) return false;
  const device = state.devices?.[id];
  const unused = state.admin_devices?.[id]?.createdAt && !device?.health && !lastSeen(device) &&
    membersOf(state, id).size === 0;
  return !unused;
}

async function listAuth(auth) {
  const records = [];
  let token;
  do {
    const { users, pageToken } = await auth.listUsers(1000, token);
    records.push(...users);
    token = pageToken;
  } while (token);
  return records;
}

const counted = (value) => Number.isInteger(value) && value >= 0 ? value : 0;

const storedCap = (value, fallback) => Number.isInteger(value) && value >= 0 ? value : fallback;

async function readBudget(root, name, now) {
  const budget = BUDGETS[name];
  const period = budget.period(now);
  const day = bangkok(now).slice(0, 10);
  const fields = ["enabled", budget.capKey, `count/${period}`];
  if (name === "line") fields.push("dailyCap", `dayCount/${day}`);
  const values = await Promise.all(fields.map((field) => read(root, `${budget.root}/${field}`)));
  const [enabled, cap, count, dailyCap, dayCount] = values;
  return { period, count: counted(count), enabled: enabled !== false,
    cap: storedCap(cap, budget.defaultCap),
    configured: values.some((value) => value !== null && value !== undefined),
    ...(name === "line" && { daily: { period: day, count: counted(dayCount), cap: storedCap(dailyCap, DEFAULT_DAILY_CAP) } }),
  };
}

function userLimits(uid, lineId, aiUse, limits, now) {
  const recent = (entry) => entry && now - entry.started < RATE_WINDOW_MS ? counted(entry.count) : 0;
  return { ai: lineId ? { used: counted(aiUse?.[lineId]?.[bangkok(now).slice(0, 10)]), max: AI_PER_USER } : null,
    claim: { used: recent(limits?.[uid]?.claim), max: RATE_MAX },
    leave: { used: recent(limits?.[uid]?.leave), max: RATE_MAX } };
}

async function snapshot(root, auth, request, now = Date.now()) {
  const me = await authorize(root, auth, request, "read", now);
  const [records, state, ai, line, trail] = await Promise.all([
    listAuth(auth),
    readAll(root, ["users", "claims", "admin_claims", "admin_devices", "admin_config/test_devices",
      "aiUse", "device_account_limits"]),
    readBudget(root, "ai", now),
    readBudget(root, "line", now),
    root.child("admin_audit").orderByKey().limitToLast(AUDIT_VIEW).get(),
  ]);
  state.admin_config = { test_devices: state["admin_config/test_devices"] };
  const ids = deviceIds(state);
  const accountsByUid = new Map();
  const disabled = new Map();
  for (const record of records) {
    const match = record.email?.match(DEVICE_EMAIL);
    if (match) {
      if (validKey(match[1]) && (!record.uid.startsWith("ard-") || ids.has(match[1]))) ids.add(match[1]);
      disabled.set(match[1], record.disabled);
    } else {
      accountsByUid.set(record.uid, record);
    }
  }
  const sorted = [...ids].sort();
  const found = await Promise.all(sorted.map((id) => readDevice(root, id)));
  state.devices = Object.fromEntries(sorted.map((id, index) => [id, found[index] ?? {}]));
  const related = new Map();
  const devices = sorted.map((id) => {
    const device = state.devices[id];
    const memberUids = [...membersOf(state, id)];
    for (const uid of memberUids) {
      if (!related.has(uid)) related.set(uid, []);
      related.get(uid).push(id);
    }
    return { id, lastSeen: lastSeen(device), protected: protectedDevice(state, id),
      ownerUid: device.owner_uid ?? null, memberUids, cap: memberCap(state, id), disabled: disabled.get(id) ?? false };
  });
  const accounts = [...new Set([...accountsByUid.keys(), ...Object.keys(state.users || {}), ...related.keys()])].map((uid) => {
    const record = accountsByUid.get(uid);
    const profile = state.users?.[uid];
    const ids = related.get(uid) || [];
    const membership = ids.map((id) => state.devices[id].members?.[uid]);
    const display = membership.find((value) => typeof value?.name === "string");
    return { uid, name: record?.displayName ?? profile?.name ?? profile?.displayName ?? display?.name ?? null,
      email: (record ? record.email : profile?.email) ?? null, lineId: profile?.line?.userId ?? null,
      disabled: record?.disabled ?? false, providers: (record?.providerData ?? []).map((item) => item.providerId),
      lastSignInAt: Date.parse(record?.metadata?.lastSignInTime) || null,
      limits: userLimits(uid, profile?.line?.userId, state.aiUse, state.device_account_limits, now),
      links: ids.map((deviceId, index) => {
        const link = profile?.devices?.[deviceId];
        const member = membership[index];
        return { deviceId, code: link?.code ?? member?.code ?? null,
          claimedAt: timestamp(link?.claimedAt ?? link?.claimed_ts ?? link?.ts ?? member?.joinedTs) };
      }) };
  });
  const claims = entries(state.claims).filter(([, value]) => validKey(value.deviceId) && typeof value.used === "boolean")
    .map(([code, claim]) => {
      const metadata = state.admin_claims?.[code];
      return { code, claimId: metadata?.claimId ?? null, deviceId: claim.deviceId, used: claim.used,
        note: metadata?.note ?? null, createdAt: metadata?.createdAt ?? null, expiresAt: metadata?.expiresAt ?? null };
    }).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.code.localeCompare(b.code));
  const audit = entries(trail.val()).map(([id, item]) => ({ id, ts: timestamp(item.ts), uid: String(item.uid ?? ""),
    who: accountsByUid.get(item.uid)?.email ?? null, by: typeof item.by === "string" ? item.by : null,
    action: String(item.action ?? ""), target: String(item.target ?? ""), status: item.status === "failed" ? "failed" : "done",
    shared: item.shared === true })).sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0) || (a.id < b.id ? 1 : -1));
  return { at: now, devices, accounts, claims, budgets: { ai, line }, audit,
    me: { shared: me.shared, expiresAt: me.expiresAt } };
}

const auditEntry = (uid, action, target, before, after, now) => {
  const { by, shared } = actor.getStore() ?? {};
  return { uid, action, target, before, after, ts: now, ...(by ? { by } : {}), ...(shared ? { shared: true } : {}) };
};

function newCode() {
  const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return raw.slice(0, 4) + "-" + raw.slice(4);
}

// reserve the code here so two requests cannot issue it at once
async function reserveCode(root, deviceId, note, expiresAt, now) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const code = newCode();
    const plain = code.replace("-", "");
    const taken = await Promise.all([`claims/${code}`, `claims/${plain}`, `admin_claims/${plain}`]
      .map((path) => read(root, path)));
    if (taken.some(Boolean)) continue;
    const claimId = randomUUID();
    const metadata = { claimId, deviceId, createdAt: now, ...(note ? { note } : {}), ...(expiresAt ? { expiresAt } : {}) };
    const reserved = await root.child(`admin_claims/${code}`).transaction(
      (current) => current === null ? metadata : undefined, undefined, false);
    if (reserved.committed) return { code, claimId };
  }
  throw unavailable();
}

const dropReservation = (root, code) => root.child(`admin_claims/${code}`).set(null).catch(() => undefined);

async function removeUnusedClaim(ref, deviceId) {
  let unused = false;
  const result = await ref.transaction((current) => {
    unused = current?.deviceId === deviceId && current.used === false;
    if (current === null) return null;
    return unused ? null : undefined;
  }, undefined, false);
  return result.committed && unused;
}

async function retireClaim(root, { code, deviceId, metadata, reason, uid, action, auditId, now }) {
  const claimId = metadata?.claimId ?? randomUUID();
  const entry = auditEntry(uid, action, deviceId, { claimId, unused: true }, { claimId, unused: false }, now);
  const auditRef = root.child(`admin_audit/${auditId}`);
  await auditRef.set({ ...entry, status: "pending" });
  if (!await removeUnusedClaim(root.child(`claims/${code}`), deviceId)) {
    await auditRef.child("status").set("failed");
    return false;
  }
  const { expiresAt, ...kept } = metadata ?? {};
  await root.update({
    [`admin_claims/${code}`]: { ...kept, claimId, deviceId, removedAt: now, reason,
      ...(reason === "expired" ? { expiredAt: expiresAt } : expiresAt ? { expiresAt } : {}) },
    [`admin_audit/${auditId}`]: entry,
  });
  return true;
}

async function expireClaims(root, now = Date.now()) {
  const candidates = (await root.child("admin_claims").orderByChild("expiresAt").startAt(1).endAt(now).get()).val();
  let count = 0;
  for (const [code, metadata] of entries(candidates)) {
    if (metadata.removedAt || metadata.checkedAt) continue;
    const claim = await read(root, `claims/${code}`);
    if (claim?.used === false && await retireClaim(root, { code, deviceId: claim.deviceId, metadata, reason: "expired",
      uid: "system", action: "expireClaim", auditId: root.child("admin_audit").push().key, now })) {
      count++;
    } else {
      await root.child(`admin_claims/${code}/checkedAt`).set(now);
    }
  }
  return count;
}

async function occupied(root, id) {
  const state = await deviceState(root, id);
  return Boolean(state.devices[id] || state.admin_devices[id]) || membersOf(state, id).size > 0 ||
    Object.values(state.claims).some((claim) => claim.deviceId === id);
}

async function nextDeviceId(root) {
  const state = await readAll(root, ["users", "claims", "admin_devices"]);
  let floor = Math.max(1, ...[...deviceIds(state)].map((id) => {
    const match = /^airraikordee-(\d{1,8})$/.exec(id);
    return match ? Number(match[1]) : 0;
  }));
  for (let attempt = 0; attempt < 50; attempt++) {
    let number;
    const taken = await root.child("admin_sequence").transaction((current) => {
      number = Math.max(current ?? 1, floor) + 1;
      return number;
    }, undefined, false);
    if (!taken.committed) throw retry();
    const id = "airraikordee-" + String(number).padStart(2, "0");
    if (!await occupied(root, id)) return id;
    floor = number;
  }
  throw unavailable();
}

async function findAuth(auth, method, key) {
  try {
    return await auth[method](key);
  } catch (failure) {
    if (failure.code === "auth/user-not-found") return null;
    throw failure;
  }
}

async function provision(root, auth, input, uid, now, auditId) {
  const { requestId } = input;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) throw invalid();
  const receiptKey = requestId.toLowerCase();
  const authUid = "ard-" + receiptKey;
  const receipt = root.child(`admin_provision/${receiptKey}`);
  const token = randomUUID();
  const began = performance.now();
  const reservation = await changeAccount(receipt, (current) => {
    if (current.uid && current.uid !== uid) return { error: missing() };
    if (current.code) return { result: current };
    if (current.leaseUntil > now) return { error: retry() };
    const lock = { uid, token, leaseUntil: now + LEASE,
      ...(current.deviceId && !current.stalled ? { deviceId: current.deviceId } : {}) };
    return { state: lock, result: lock };
  });
  if (reservation.code) return { deviceId: reservation.deviceId, code: reservation.code };

  let deviceId = reservation.deviceId;
  let password;
  let reserved;
  const assignId = async () => {
    const id = await nextDeviceId(root);
    return changeAccount(receipt, (current) => current.token === token
      ? { state: { ...current, deviceId: id }, result: id } : { error: retry() });
  };
  try {
    deviceId ??= await assignId();
    const priorAuth = await findAuth(auth, "getUser", authUid);
    if (priorAuth) {
      if (priorAuth.email !== deviceEmail(deviceId)) throw unavailable();
    } else {
      password = randomBytes(32).toString("base64url") + "aA9!";
      for (let attempt = 0; ; attempt++) {
        try {
          await auth.createUser({ uid: authUid, email: deviceEmail(deviceId), password });
          break;
        } catch (failure) {
          if (failure.code !== "auth/email-already-exists" || attempt >= 49) throw failure;
          deviceId = await assignId();
        }
      }
    }

    if (await occupied(root, deviceId)) throw error("already-exists", "มี ID เครื่องนี้แล้ว");
    reserved = await reserveCode(root, deviceId, "", null, now);
    const { code, claimId } = reserved;
    if (await read(root, `admin_provision/${receiptKey}/token`) !== token) throw retry();
    await root.update({
      [`devices/${deviceId}/created_ts`]: now,
      [`admin_devices/${deviceId}`]: { createdAt: now, cap: 8 },
      [`claims/${code}`]: { deviceId, used: false },
      [`admin_provision/${receiptKey}`]: { uid, deviceId, code, ts: now },
      [`admin_audit/${auditId}`]: auditEntry(uid, "provision", deviceId, { exists: false },
        { exists: true, cap: 8, claimId }, now),
    });
    return { deviceId, code, ...(password ? { password } : {}) };
  } catch (failure) {
    // the write may have worked even if its reply was lost, so check before cleaning up
    const current = (await receipt.get().catch(() => null))?.val();
    if (current?.code && current.uid === uid) return { deviceId: current.deviceId, code: current.code };
    // leave time to clean up before another request takes the lease
    if (current?.token === token && current.leaseUntil - now - (performance.now() - began) > 30_000) {
      try {
        if (reserved) await dropReservation(root, reserved.code);
        const account = await findAuth(auth, "getUser", authUid);
        if (account && account.email === deviceEmail(deviceId)) await auth.deleteUser(authUid);
        await receipt.transaction((value) => value?.token === token || value === null
          ? { uid, ...(deviceId ? { deviceId } : {}), ...(failure?.code === "already-exists" ? { stalled: true } : {}) }
          : undefined);
      } catch {
        throw unavailable();
      }
    }
    if (failure instanceof HttpsError) throw failure;
    throw unavailable();
  }
}

async function withLock(root, path, now, work) {
  const lock = root.child(path);
  const token = randomUUID();
  const acquired = await lock.transaction((current) => {
    if (current?.until > now) return;
    return { token, until: now + LEASE };
  });
  if (!acquired.committed) throw retry();
  try {
    return await work();
  } finally {
    await lock.transaction((current) => current === null || current.token === token ? null : undefined)
      .catch(() => undefined);
  }
}

async function swapValue(ref, expected, next) {
  let matched = false;
  const result = await ref.transaction((current) => {
    matched = (current ?? null) === expected;
    if (matched) return next;
    return current === null ? null : undefined;
  }, undefined, false);
  return result.committed && matched;
}

async function unlink(root, state, input, uid, now, auditId) {
  const { action, deviceId, confirmation, nextUid } = input;
  const all = action === "unlinkAll";
  const members = membersOf(state, deviceId);
  if (!members.size || (!all && !members.has(input.uid))) throw missing();
  const phrase = all ? `release ${deviceId}` : members.size === 1 ? "release device" : deviceId;
  if (confirmation !== phrase) throw error("failed-precondition", `พิมพ์ ${phrase} เพื่อยืนยัน`);
  if (protectedDevice(state, deviceId) && input.acknowledged !== true) {
    throw error("failed-precondition", "ยืนยันผลต่อเครื่องจริง");
  }
  const device = state.devices[deviceId];
  const beforeOwner = device?.owner_uid ?? null;
  const removed = all ? [...members] : [input.uid];
  for (const member of removed) members.delete(member);
  let owner = members.size ? beforeOwner : null;
  if (owner && !members.has(owner)) {
    if (!members.has(nextUid)) throw error("failed-precondition", "เลือกผู้ดูแลเครื่องคนใหม่");
    owner = nextUid;
  }

  const updates = {};
  for (const member of removed) {
    updates[`users/${member}/devices/${deviceId}`] = null;
    if (state.users[member]?.selected_device === deviceId) updates[`users/${member}/selected_device`] = null;
    if (device?.members?.[member] !== undefined) updates[`devices/${deviceId}/members/${member}`] = null;
  }
  if (!members.size) {
    updates[`devices/${deviceId}/meta/name`] = null;
    updates[`devices/${deviceId}/meta/room`] = null;
  }
  if (owner && !device?.members?.[owner]) updates[`devices/${deviceId}/members/${owner}`] = true;
  updates[`admin_audit/${auditId}`] = auditEntry(uid, action, deviceId,
    { memberUids: [...members, ...removed], ownerUid: beforeOwner ?? "" },
    { memberUids: [...members], ownerUid: owner ?? "" }, now);

  const ownerRef = root.child(`devices/${deviceId}/owner_uid`);
  if (owner !== beforeOwner && !await swapValue(ownerRef, beforeOwner, owner)) throw retry();
  try {
    await root.update(updates);
  } catch {
    if (owner !== beforeOwner) await swapValue(ownerRef, owner, beforeOwner).catch(() => undefined);
    throw unavailable();
  }
  return { ok: true };
}

async function changeDevice(root, auth, input, uid, now, auditId) {
  const { action, deviceId, code, note, days, cap } = input;
  if (!validKey(deviceId) || deviceId.length > 80) throw invalid();
  if (action === "createClaim" && (typeof note !== "string" || note.trim().length > 120 ||
      days !== null && (!Number.isInteger(days) || days < 1 || days > 365))) throw invalid();
  if (action === "revokeClaim" && (typeof code !== "string" || !CODE_PATTERN.test(code))) throw invalid();
  if (action === "cap" && (!Number.isInteger(cap) || cap < 1 || cap > 100)) throw invalid();
  if (action === "unlink" && (!validKey(input.uid) || (input.nextUid !== undefined && !validKey(input.nextUid)))) throw invalid();

  if (action === "revokeClaim") {
    const claim = await read(root, `claims/${code}`);
    if (claim?.deviceId !== deviceId) throw missing();
    const used = () => error("failed-precondition", "รหัสนี้ถูกใช้แล้ว");
    if (claim.used !== false) throw used();
    const metadata = await read(root, `admin_claims/${code}`);
    if (!await retireClaim(root, { code, deviceId, metadata, reason: "revoked", uid, action, auditId, now })) throw used();
    return { ok: true };
  }

  const known = async () => {
    const state = await deviceState(root, deviceId);
    const exists = state.devices[deviceId] || state.admin_devices[deviceId] || membersOf(state, deviceId).size ||
      Object.values(state.claims).some((claim) => claim.deviceId === deviceId) ||
      await findAuth(auth, "getUserByEmail", deviceEmail(deviceId));
    if (!exists) throw missing();
    return state;
  };
  if (action === "createClaim") {
    await known();
    const expiresAt = days === null ? null : now + days * DAY;
    const reserved = await reserveCode(root, deviceId, note.trim(), expiresAt, now);
    try {
      await root.update({
        [`claims/${reserved.code}`]: { deviceId, used: false },
        [`admin_audit/${auditId}`]: auditEntry(uid, action, deviceId, { exists: false },
          { exists: true, claimId: reserved.claimId, expiresAt }, now),
      });
    } catch {
      if (!await read(root, `claims/${reserved.code}`)) await dropReservation(root, reserved.code);
      throw unavailable();
    }
    return { code: reserved.code };
  }

  return withLock(root, `admin_device_locks/${deviceId}`, now, async () => {
    if (action !== "cap") return unlink(root, await deviceState(root, deviceId), input, uid, now, auditId);
    const state = await known();
    if (cap < membersOf(state, deviceId).size) throw error("failed-precondition", "จำนวนจำกัดต่ำกว่าจำนวนที่ผูกอยู่");
    await root.update({
      [`admin_devices/${deviceId}/cap`]: cap,
      [`admin_audit/${auditId}`]: auditEntry(uid, action, deviceId, { cap: memberCap(state, deviceId) }, { cap }, now),
    });
    return { ok: true };
  });
}

async function manageAuth(root, auth, input, uid, now, auditId) {
  const reset = input.action === "deviceReset";
  const device = reset || input.action === "deviceAuth";
  if (!reset && typeof input.disabled !== "boolean") throw invalid();
  const stopping = reset || input.disabled;
  let record;
  let target;
  if (device) {
    target = input.deviceId;
    if (!validKey(target) || target.length > 80) throw invalid();
    if (stopping) {
      if (protectedDevice(await deviceState(root, target), target)) {
        throw error("failed-precondition", "เครื่องนี้ได้รับการป้องกัน");
      }
      if (input.confirmation !== target || input.acknowledged !== true) {
        throw error("failed-precondition", "ยืนยัน ID เครื่องและผลต่อเครื่องจริง");
      }
    }
    record = await findAuth(auth, "getUserByEmail", deviceEmail(target));
  } else {
    target = input.uid;
    if (!validKey(target) || target === uid) throw invalid();
    record = await findAuth(auth, "getUser", target);
    if (DEVICE_EMAIL.test(record?.email ?? "")) throw missing();
    if (actor.getStore()?.shared && await read(root, `admin_users/${target}`) === true) {
      throw error("permission-denied", "บัญชีกลางจัดการบัญชีผู้ดูแลไม่ได้");
    }
  }
  if (!record) throw missing();
  if (!device && stopping && input.confirmation !== (record.email || record.uid)) {
    throw error("failed-precondition", "พิมพ์อีเมลหรือ UID ของบัญชีเพื่อยืนยัน");
  }
  const key = createHash("sha256").update(record.uid).digest("hex");
  return withLock(root, `admin_auth_locks/${key}`, now, async () => {
    const live = await auth.getUser(record.uid);
    const password = reset ? randomBytes(32).toString("base64url") + "aA9!" : null;
    const entry = auditEntry(uid, input.action, target, { disabled: live.disabled },
      reset ? { disabled: live.disabled, credentialChanged: true } : { disabled: input.disabled }, now);
    const auditRef = root.child(`admin_audit/${auditId}`);
    await auditRef.set({ ...entry, status: "pending" });
    try {
      await auth.updateUser(record.uid, password ? { password } : { disabled: input.disabled });
    } catch {
      await auditRef.child("status").set("failed");
      throw unavailable();
    }
    await auditRef.set(entry).catch(() => undefined);
    return password ? { deviceId: target, password } : { ok: true };
  });
}

async function auditedReset(root, path, { uid, action, target, detail, auditId, now }) {
  const auditRef = root.child(`admin_audit/${auditId}`);
  // The database drops null fields, so an absent value is spelled out.
  const entry = (before) => auditEntry(uid, action, target, { ...detail, value: before ?? "unset" }, { ...detail, value: "unset" }, now);
  let before = await read(root, path) ?? null;
  await auditRef.set({ ...entry(before), status: "pending" });
  try {
    await root.child(path).transaction((current) => {
      before = current;
      return null;
    }, undefined, false);
  } catch {
    await auditRef.child("status").set("failed");
    throw unavailable();
  }
  await auditRef.set(entry(before)).catch(() => undefined);
  return { ok: true };
}

async function resetUserLimit(root, input, uid, now, auditId) {
  const { uid: target, limit } = input;
  if (!validKey(target) || !USER_LIMITS.includes(limit)) throw invalid();
  let path = `device_account_limits/${target}/${limit}`;
  if (limit === "ai") {
    const lineId = await read(root, `users/${target}/line/userId`);
    if (!validKey(lineId)) throw error("failed-precondition", "บัญชีนี้ยังไม่เชื่อม LINE");
    path = `aiUse/${lineId}`;
  }
  return auditedReset(root, path, { uid, action: input.action, target, detail: { limit }, auditId, now });
}

async function changeBudget(root, input, uid, now, auditId) {
  const { action, budget: name, confirmation, enabled, cap, dailyCap } = input;
  if (!Object.hasOwn(BUDGETS, name)) throw invalid();
  const budget = BUDGETS[name];
  if (action === "resetBudget") {
    const phrase = `reset ${name}`;
    if (confirmation !== phrase) throw error("failed-precondition", `พิมพ์ ${phrase} เพื่อยืนยัน`);
    const period = budget.period(now);
    return auditedReset(root, `${budget.root}/count/${period}`,
      { uid, action, target: name, detail: { period }, auditId, now });
  }

  const validCap = (value) => Number.isInteger(value) && value >= 0 && value <= 1_000_000;
  const changes = {};
  if (action === "toggleBudget") {
    if (typeof enabled !== "boolean") throw invalid();
    changes.enabled = enabled;
  } else {
    if (!validCap(cap)) throw invalid();
    changes[budget.capKey] = cap;
    if (dailyCap !== undefined) {
      if (name !== "line" || !validCap(dailyCap)) throw invalid();
      changes.dailyCap = dailyCap;
    }
    if (enabled !== undefined) {
      if (typeof enabled !== "boolean") throw invalid();
      const phrase = `set ${name}`;
      if (confirmation !== phrase) throw error("failed-precondition", `พิมพ์ ${phrase} เพื่อยืนยัน`);
      changes.enabled = enabled;
    }
  }
  return withLock(root, `admin_budget_locks/${name}`, now, async () => {
    const before = {};
    const after = {};
    const updates = {};
    await Promise.all(Object.entries(changes).map(async ([field, value]) => {
      const path = `${budget.root}/${field}`;
      const previous = await read(root, path);
      const key = field === budget.capKey ? "cap" : field;
      before[key] = action === "toggleBudget" ? previous !== false : previous ?? "unset";
      after[key] = value;
      updates[path] = value;
    }));
    updates[`admin_audit/${auditId}`] = auditEntry(uid, action, name, before, after, now);
    await root.update(updates);
    return { ok: true };
  });
}

async function mutate(root, auth, request, now = Date.now()) {
  const { uid, shared } = await authorize(root, auth, request, "write", now);
  const input = request.data;
  if (!input || typeof input !== "object") throw invalid();
  const by = cleanName(input.by);
  if (shared && !by) throw error("failed-precondition", "ระบุชื่อผู้ใช้งานก่อนทำรายการ");
  return actor.run({ by, shared }, () => dispatch(root, auth, input, uid, now));
}

async function dispatch(root, auth, input, uid, now) {
  const auditId = root.child("admin_audit").push().key;
  switch (input.action) {
  case "provision": return provision(root, auth, input, uid, now, auditId);
  case "createClaim":
  case "revokeClaim":
  case "cap":
  case "unlink":
  case "unlinkAll": return changeDevice(root, auth, input, uid, now, auditId);
  case "account":
  case "deviceAuth":
  case "deviceReset": return manageAuth(root, auth, input, uid, now, auditId);
  case "resetUserLimit": return resetUserLimit(root, input, uid, now, auditId);
  case "resetBudget":
  case "setBudget":
  case "toggleBudget": return changeBudget(root, input, uid, now, auditId);
  default: throw invalid();
  }
}

module.exports = { snapshot, mutate, expireClaims };
