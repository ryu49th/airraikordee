const { HttpsError } = require("firebase-functions/v2/https");
const { activeDevice } = require("./devices");

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;
const MESSAGES = {
  already_has_device: "บัญชีนี้ผูกกับเครื่องแล้ว",
  bad_code: "ไม่พบรหัสนี้",
  code_used: "รหัสนี้ถูกใช้ไปแล้ว",
};

function failed(reason) {
  return new HttpsError("failed-precondition", MESSAGES[reason], { reason });
}

function authenticatedUid(request) {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "กรุณาเข้าสู่ระบบ");
  return request.auth.uid;
}

function validKey(key) {
  return typeof key === "string" && key.length > 0 && Buffer.byteLength(key) <= 768 &&
    !/[.#$\[\]/\x00-\x1f\x7f]/.test(key) && !Object.hasOwn(Object.prototype, key);
}

async function rateLimit(root, uid, operation, now) {
  const result = await root.child(`device_account_limits/${uid}/${operation}`).transaction((current) => {
    if (!current || now - current.started >= RATE_WINDOW_MS) return { started: now, count: 1 };
    if (current.count >= RATE_MAX) return;
    return { ...current, count: current.count + 1 };
  });
  if (!result.committed) throw new HttpsError("resource-exhausted", "ลองใหม่ในอีกสักครู่");
}

async function changeAccount(root, change) {
  let outcome;
  await root.transaction((state) => {
    outcome = change(state || {});
    // The first transaction run can see an empty cache before the server supplies its state.
    return outcome.state === undefined ? state : outcome.state;
  }, undefined, false);
  if (outcome.error) throw outcome.error;
  return outcome.result;
}

async function claimDevice(root, request, now = Date.now()) {
  const uid = authenticatedUid(request);
  await rateLimit(root, uid, "claim", now);
  const { code, room } = request.data || {};
  const raw = typeof code === "string" && code.trim().toUpperCase();
  if (!raw || !/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(raw)) throw failed("bad_code");
  if (room !== undefined && (typeof room !== "string" || room.trim().length > 80)) {
    throw new HttpsError("invalid-argument", "ชื่อห้องยาวเกินไปหรือไม่ถูกต้อง");
  }
  const plain = raw.replace("-", "");
  const dashed = plain.slice(0, 4) + "-" + plain.slice(4);

  // Current database rules still allow direct client claims, so they can bypass this guard.
  return changeAccount(root, (state) => {
    const user = state.users?.[uid];
    const active = activeDevice(user);
    const claimKey = state.claims?.[dashed] ? dashed : plain;
    const claim = state.claims?.[claimKey];
    const deviceId = claim?.deviceId;
    const sameLink = active && active === deviceId && user.devices[active]?.code === claimKey;
    if (active && !sameLink) return { error: failed("already_has_device") };
    if (!validKey(deviceId) || typeof claim.used !== "boolean") return { error: failed("bad_code") };
    if (claim.used) return sameLink ? { result: { deviceId } } : { error: failed("code_used") };

    const device = state.devices?.[deviceId];
    if (device?.owner_uid && device.owner_uid !== uid) return { error: failed("code_used") };
    state.users ??= {};
    state.users[uid] ??= {};
    state.users[uid].devices = { [deviceId]: { code: claimKey, ...(room?.trim() ? { room: room.trim() } : {}) } };
    state.devices ??= {};
    state.devices[deviceId] ??= {};
    state.devices[deviceId].owner_uid = uid;
    state.devices[deviceId].members ??= {};
    state.devices[deviceId].members[uid] = true;
    claim.used = true;
    return { state, result: { deviceId } };
  });
}

module.exports = { claimDevice };
