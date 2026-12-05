const { createHash, randomBytes, randomInt, randomUUID } = require("node:crypto");
const { HttpsError } = require("firebase-functions/v2/https");
const { changeAccount, membersOf, memberCap, removeDeviceLinks, validKey } = require("./device-accounts");

const DAY = 86_400_000;
const LEASE = 180_000;
const CODE_PATTERN = /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/;
const REQUEST_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DEVICE_EMAIL = /^device-(.+)@devices\.airraikordee\.example$/i;
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const entries = (value) => Object.entries(value || {});
const deviceEmail = (id) => `device-${id}@devices.airraikordee.example`;
const protectedDevice = (state, id) => id === "airraikordee-01" ||
  Object.hasOwn(state.admin_config?.protected || {}, id) ||
  (Array.isArray(state.admin_config?.protected) && state.admin_config.protected.includes(id));
const error = (code, message) => new HttpsError(code, message);
const invalid = () => error("invalid-argument", "ตรวจสอบข้อมูลแล้วลองใหม่");
const missing = () => error("not-found", "ไม่พบรายการนี้");
const retry = () => error("aborted", "รายการกำลังดำเนินการ ลองใหม่อีกครั้ง");
const unavailable = () => error("unavailable", "ระบบขัดข้อง ลองใหม่อีกครั้ง");

async function authorize(root, auth, request, kind, now) {
  const uid = request.auth?.uid;
  if (!uid) throw error("unauthenticated", "กรุณาเข้าสู่ระบบ");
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
  const limited = await root.child(`admin_limits/${uid}/${kind}`).transaction((current) => {
    if (!current || now - current.started >= 60_000) return { started: now, count: 1 };
    if (current.count >= (kind === "read" ? 60 : 20)) return;
    return { ...current, count: current.count + 1 };
  });
  if (!limited.committed) throw error("resource-exhausted", "ทำรายการบ่อยเกินไป ลองใหม่ในอีกสักครู่");
  return uid;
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
  const ids = new Set(Object.keys(state.devices || {}));
  for (const [, user] of entries(state.users)) {
    for (const [id] of entries(user.devices)) ids.add(id);
  }
  for (const [, claim] of entries(state.claims)) {
    if (validKey(claim.deviceId)) ids.add(claim.deviceId);
  }
  return ids;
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

async function snapshot(root, auth, request, now = Date.now()) {
  await authorize(root, auth, request, "read", now);
  const paths = ["devices", "users", "claims", "admin_claims", "admin_devices", "admin_config"];
  const [records, ...values] = await Promise.all([
    listAuth(auth),
    ...paths.map(async (path) => (await root.child(path).get()).val()),
  ]);
  const state = Object.fromEntries(paths.map((path, index) => [path, values[index]]));
  const ids = deviceIds(state);
  const accountsByUid = new Map();
  const disabled = new Map();
  for (const record of records) {
    const match = record.email?.match(DEVICE_EMAIL);
    if (match) {
      if (!record.uid.startsWith("ard-") || ids.has(match[1])) ids.add(match[1]);
      disabled.set(match[1], record.disabled);
    } else {
      accountsByUid.set(record.uid, record);
    }
  }
  const related = new Map();
  const devices = [...ids].sort().map((id) => {
    const device = state.devices?.[id];
    const memberUids = [...membersOf(state, id)];
    for (const uid of memberUids) {
      if (!related.has(uid)) related.set(uid, []);
      related.get(uid).push(id);
    }
    return { id, lastSeen: lastSeen(device), protected: protectedDevice(state, id),
      ownerUid: device?.owner_uid ?? null, memberUids, cap: memberCap(state, id), disabled: disabled.get(id) ?? false };
  });
  const accounts = [...new Set([...accountsByUid.keys(), ...Object.keys(state.users || {}), ...related.keys()])].map((uid) => {
    const record = accountsByUid.get(uid);
    const profile = state.users?.[uid];
    const ids = related.get(uid) || [];
    const membership = ids.map((id) => state.devices?.[id]?.members?.[uid]);
    const display = membership.find((value) => typeof value?.name === "string");
    return { uid, name: record?.displayName ?? profile?.name ?? profile?.displayName ?? display?.name ?? null,
      email: record?.email ?? profile?.email ?? null, lineId: profile?.line?.userId ?? null, disabled: record?.disabled ?? false,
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
      return { code, deviceId: claim.deviceId, used: claim.used, note: metadata?.note ?? null,
        createdAt: metadata?.createdAt ?? null, expiresAt: metadata?.expiresAt ?? null };
    }).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.code.localeCompare(b.code));
  return { devices, accounts, claims };
}

function audit(state, key, uid, action, target, before, after, now) {
  state.admin_audit ??= {};
  state.admin_audit[key] = { uid, action, target, before, after, ts: now };
}

function newCode() {
  const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return raw.slice(0, 4) + "-" + raw.slice(4);
}

function addClaim(state, deviceId, note, expiresAt, now) {
  state.claims ??= {};
  state.admin_claims ??= {};
  for (let attempt = 0; attempt < 25; attempt++) {
    const code = newCode();
    const plain = code.replace("-", "");
    if (state.claims[code] || state.claims[plain] || state.admin_claims[code] || state.admin_claims[plain]) continue;
    state.claims[code] = { deviceId, used: false };
    state.admin_claims[code] = { deviceId, createdAt: now, ...(note ? { note } : {}), ...(expiresAt ? { expiresAt } : {}) };
    return code;
  }
  throw unavailable();
}

function releaseClaim(state, code, claim, now, reason) {
  state.admin_claims ??= {};
  state.admin_claims[code] = { ...state.admin_claims[code], deviceId: claim.deviceId, removedAt: now, reason };
  delete state.claims[code];
}

async function expireClaims(root, now = Date.now()) {
  const candidates = (await root.child("admin_claims").orderByChild("expiresAt").startAt(1).endAt(now).get()).val();
  const pending = entries(candidates).filter(([, value]) => !value.removedAt && !value.checkedAt)
    .map(([code]) => [code, root.child("admin_audit").push().key]);
  if (!pending.length) return;
  return changeAccount(root, (state) => {
    let count = 0;
    for (const [code, auditId] of pending) {
      const claim = state.claims?.[code];
      const expiry = state.admin_claims?.[code]?.expiresAt;
      if (claim?.used === false && expiry > 0 && expiry <= now) {
        releaseClaim(state, code, claim, now, "expired");
        const metadata = state.admin_claims[code];
        metadata.expiredAt = metadata.expiresAt;
        delete metadata.expiresAt;
        audit(state, auditId, "system", "expireClaim", claim.deviceId, { unused: true }, { unused: false }, now);
        count++;
      } else if (claim?.used === true && expiry > 0 && expiry <= now) {
        state.admin_claims[code].checkedAt = now;
      }
    }
    return { state, result: count };
  });
}

function nextDeviceId(state) {
  const prior = Math.max(state.admin_sequence ?? 1, ...[...deviceIds(state)].map((id) => {
    const match = /^airraikordee-(\d{1,8})$/.exec(id);
    return match ? Number(match[1]) : 0;
  }));
  state.admin_sequence = prior + 1;
  return "airraikordee-" + String(prior + 1).padStart(2, "0");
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
  const path = `admin_provision/${receiptKey}`;
  const token = randomUUID();
  const began = performance.now();
  const reservation = await changeAccount(root, (state) => {
    state.admin_provision ??= {};
    const current = state.admin_provision[receiptKey];
    if (current && current.uid !== uid) return { error: missing() };
    if (current?.code) return { result: current };
    if (current?.leaseUntil > now) return { error: retry() };
    const lock = { uid, token, leaseUntil: now + LEASE, deviceId: current?.deviceId && !current.stalled ? current.deviceId : nextDeviceId(state) };
    state.admin_provision[receiptKey] = lock;
    return { state, result: lock };
  });
  if (reservation.code) return { deviceId: reservation.deviceId, code: reservation.code };

  let deviceId = reservation.deviceId;
  let password;
  try {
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
          deviceId = await changeAccount(root, (state) => {
            const current = state.admin_provision?.[receiptKey];
            if (current?.token !== token) return { error: retry() };
            current.deviceId = nextDeviceId(state);
            return { state, result: current.deviceId };
          });
        }
      }
    }

    const code = await changeAccount(root, (state) => {
      const current = state.admin_provision?.[receiptKey];
      if (current?.token !== token) return { error: retry() };
      if (deviceIds(state).has(deviceId)) return { error: error("already-exists", "มี ID เครื่องนี้แล้ว") };
      state.devices ??= {};
      state.admin_devices ??= {};
      state.devices[deviceId] = { created_ts: now };
      state.admin_devices[deviceId] = { createdAt: now, cap: 8 };
      const value = addClaim(state, deviceId, "", null, now);
      state.admin_provision[receiptKey] = { uid, deviceId, code: value, ts: now };
      audit(state, auditId, uid, "provision", deviceId, { exists: false }, { exists: true, cap: 8 }, now);
      return { state, result: value };
    });
    return { deviceId, code, ...(password ? { password } : {}) };
  } catch (failure) {
    // A lost transaction response can leave a committed receipt, so read it before compensating.
    const current = (await root.child(path).get().catch(() => null))?.val();
    if (current?.code && current.uid === uid) return { deviceId: current.deviceId, code: current.code };
    // Leave time for compensation before another invocation can acquire the lease.
    if (current?.token === token && current.leaseUntil - now - (performance.now() - began) > 30_000) {
      try {
        const account = await findAuth(auth, "getUser", authUid);
        if (account?.email === deviceEmail(deviceId)) await auth.deleteUser(authUid);
        await root.child(path).transaction((receipt) => receipt?.token === token
          ? { uid, deviceId, ...(failure?.code === "already-exists" ? { stalled: true } : {}) }
          : undefined);
      } catch {
        throw unavailable();
      }
    }
    if (failure instanceof HttpsError) throw failure;
    throw unavailable();
  }
}

function ensureDevice(state, id) {
  return state.devices?.[id] || state.admin_devices?.[id] ||
    entries(state.claims).some(([, claim]) => claim?.deviceId === id) || membersOf(state, id).size > 0;
}

async function changeDevice(root, auth, input, uid, now, auditId) {
  const { action, deviceId, code, note, days, cap, confirmation, nextUid } = input;
  if (!validKey(deviceId) || deviceId.length > 80) throw invalid();
  if (action === "createClaim" && (typeof note !== "string" || note.trim().length > 120 ||
      !Number.isInteger(days) || days < 1 || days > 365)) throw invalid();
  if (action === "revokeClaim" && (typeof code !== "string" || !CODE_PATTERN.test(code))) throw invalid();
  if (action === "cap" && (!Number.isInteger(cap) || cap < 1 || cap > 100)) throw invalid();
  if (action === "unlink" && (!validKey(input.uid) || (nextUid !== undefined && !validKey(nextUid)))) throw invalid();
  if (action === "unlinkAll" && confirmation !== `release ${deviceId}`) {
    throw error("failed-precondition", `พิมพ์ release ${deviceId} เพื่อยืนยัน`);
  }
  const known = (action === "createClaim" || action === "cap") &&
    await findAuth(auth, "getUserByEmail", deviceEmail(deviceId));
  return changeAccount(root, (state) => {
    if (!known && !ensureDevice(state, deviceId)) return { error: missing() };
    if (action === "createClaim") {
      const value = addClaim(state, deviceId, note.trim(), now + days * DAY, now);
      audit(state, auditId, uid, action, deviceId, { exists: false }, { exists: true, expiresAt: now + days * DAY }, now);
      return { state, result: { code: value } };
    }
    if (action === "revokeClaim") {
      const claim = state.claims?.[code];
      if (claim?.deviceId !== deviceId) return { error: missing() };
      if (claim.used !== false) return { error: error("failed-precondition", "รหัสนี้ถูกใช้แล้ว") };
      releaseClaim(state, code, claim, now, "revoked");
      audit(state, auditId, uid, action, deviceId, { unused: 1 }, { unused: 0 }, now);
      return { state, result: { ok: true } };
    }
    const members = membersOf(state, deviceId);
    if (action === "cap") {
      if (cap < members.size) return { error: error("failed-precondition", "จำนวนจำกัดต่ำกว่าจำนวนที่ผูกอยู่") };
      const before = memberCap(state, deviceId);
      state.admin_devices ??= {};
      state.admin_devices[deviceId] = { ...state.admin_devices[deviceId], cap };
      audit(state, auditId, uid, action, deviceId, { cap: before }, { cap }, now);
      return { state, result: { ok: true } };
    }
    const all = action === "unlinkAll";
    if (!members.size || (!all && !members.has(input.uid))) return { error: missing() };
    if (!all && members.size === 1 && confirmation !== "release device") {
      return { error: error("failed-precondition", "พิมพ์ release device เพื่อปลดบัญชีสุดท้าย") };
    }
    const beforeOwner = state.devices?.[deviceId]?.owner_uid ?? null;
    const removed = all ? [...members] : [input.uid];
    for (const member of removed) members.delete(member);
    let owner = members.size ? beforeOwner || undefined : null;
    if (owner && !members.has(owner)) {
      if (!members.has(nextUid)) return { error: error("failed-precondition", "เลือกผู้ดูแลเครื่องคนใหม่") };
      owner = nextUid;
    }
    removeDeviceLinks(state, deviceId, removed, owner);
    audit(state, auditId, uid, action, deviceId, { memberUids: [...members, ...removed], ownerUid: beforeOwner ?? "" },
      { memberUids: [...members], ownerUid: owner ?? "" }, now);
    return { state, result: { ok: true } };
  });
}

async function manageAuth(root, auth, input, uid, now, auditId) {
  const reset = input.action === "deviceReset";
  const device = reset || input.action === "deviceAuth";
  if (!reset && typeof input.disabled !== "boolean") throw invalid();
  let record;
  let target;
  if (device) {
    target = input.deviceId;
    if (!validKey(target) || target.length > 80) throw invalid();
    const config = (await root.child("admin_config").get()).val();
    if ((reset || (input.disabled && protectedDevice({ admin_config: config }, target))) &&
        (input.confirmation !== target || input.acknowledged !== true)) {
      throw error("failed-precondition", "ยืนยัน ID เครื่องและผลต่อเครื่องจริง");
    }
    record = await findAuth(auth, "getUserByEmail", deviceEmail(target));
  } else {
    target = input.uid;
    if (!validKey(target) || target === uid) throw invalid();
    record = await findAuth(auth, "getUser", target);
    if (DEVICE_EMAIL.test(record?.email ?? "")) throw missing();
  }
  if (!record) throw missing();
  const lock = root.child(`admin_auth_locks/${createHash("sha256").update(record.uid).digest("hex")}`);
  const token = randomUUID();
  const acquired = await lock.transaction((current) => {
    if (current?.until > now) return;
    return { token, until: now + LEASE };
  });
  if (!acquired.committed) throw retry();
  try {
    const live = await auth.getUser(record.uid);
    const password = reset ? randomBytes(32).toString("base64url") + "aA9!" : null;
    const auditEntry = { uid, action: input.action, target, before: { disabled: live.disabled },
      after: reset ? { disabled: live.disabled, credentialChanged: true } : { disabled: input.disabled }, ts: now };
    const auditRef = root.child(`admin_audit/${auditId}`);
    await auditRef.set({ ...auditEntry, status: "pending" });
    try {
      await auth.updateUser(record.uid, password ? { password } : { disabled: input.disabled });
    } catch {
      await auditRef.child("status").set("failed");
      throw unavailable();
    }
    await auditRef.set(auditEntry).catch(() => undefined);
    return password ? { deviceId: target, password } : { ok: true };
  } finally {
    await lock.transaction((current) => current?.token === token ? null : undefined).catch(() => undefined);
  }
}

async function mutate(root, auth, request, now = Date.now()) {
  const uid = await authorize(root, auth, request, "write", now);
  const input = request.data;
  if (!input || typeof input !== "object") throw invalid();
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
  default: throw invalid();
  }
}

module.exports = { snapshot, mutate, expireClaims };
