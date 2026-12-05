const { HttpsError } = require("firebase-functions/v2/https");
const { activeDevice } = require("./devices");
const { userUid } = require("./sessions");

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;
const LEAVE_RETRY_MS = 600_000;
const LEAVE_ACTIONS = new Set(["leave", "transfer", "deleteForAll"]);
const MESSAGES = {
  already_has_device: "บัญชีนี้ผูกกับเครื่องแล้ว",
  bad_code: "ไม่พบรหัสนี้",
  code_used: "รหัสนี้ถูกใช้ไปแล้ว",
  code_expired: "รหัสนี้หมดอายุแล้ว",
  device_full: "เครื่องนี้มีผู้ใช้ครบแล้ว",
  owner_has_members: "ยังมีสมาชิกในเครื่องนี้",
  not_member: "ไม่พบสมาชิกในเครื่องนี้",
};

function failed(reason) {
  return new HttpsError("failed-precondition", MESSAGES[reason], { reason });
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
  const uid = await userUid(root, request);
  await rateLimit(root, uid, "claim", now);
  const { code, room, house } = request.data || {};
  const raw = typeof code === "string" && code.trim().toUpperCase();
  if (!raw || !/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(raw)) throw failed("bad_code");
  for (const name of [room, house]) {
    if (name !== undefined && (typeof name !== "string" || name.trim().length > 80)) {
      throw new HttpsError("invalid-argument", "ชื่อยาวเกินไปหรือไม่ถูกต้อง");
    }
  }
  const plain = raw.replace("-", "");
  const dashed = plain.slice(0, 4) + "-" + plain.slice(4);

  return changeAccount(root, (state) => {
    const user = state.users?.[uid];
    const active = activeDevice(user);
    const claimKey = state.claims?.[dashed] ? dashed : plain;
    const claim = state.claims?.[claimKey];
    const deviceId = claim?.deviceId;
    const sameLink = active && active === deviceId && user.devices[active]?.code === claimKey;
    if (active && !sameLink) return { error: failed("already_has_device") };
    if (!validKey(deviceId) || typeof claim.used !== "boolean") return { error: failed("bad_code") };
    // the naming step repeats the claim with the names, since clients cannot write them
    if (house !== undefined && !claim.used) return { error: failed("bad_code") };
    if (claim.used) {
      if (!sameLink) return { error: failed("code_used") };
      if (house === undefined) return { result: claimed(state.devices?.[deviceId], uid, deviceId) };
      const named = state.devices?.[deviceId];
      if (room?.trim()) user.devices[deviceId].room = room.trim();
      if (named?.owner_uid === uid) {
        named.meta = { ...named.meta, ...(house.trim() && { name: house.trim() }), ...(room?.trim() && { room: room.trim() }) };
      }
      return { state, result: claimed(named, uid, deviceId) };
    }

    const expiresAt = state.admin_claims?.[claimKey]?.expiresAt;
    if (typeof expiresAt === "number" && expiresAt <= now) return { error: failed("code_expired") };

    const device = state.devices?.[deviceId];
    const existingMembers = membersOf(state, deviceId);
    if (!existingMembers.has(uid) && existingMembers.size >= memberCap(state, deviceId)) {
      return { error: failed("device_full") };
    }
    state.users ??= {};
    state.users[uid] ??= {};
    state.users[uid].devices ??= {};
    state.users[uid].devices[deviceId] = { code: claimKey, claimedAt: now, ...(room?.trim() ? { room: room.trim() } : {}) };
    state.devices ??= {};
    state.devices[deviceId] ??= {};
    if (!device?.owner_uid && existingMembers.size <= 1) {
      state.devices[deviceId].owner_uid = existingMembers.values().next().value ?? uid;
    }
    state.devices[deviceId].members ??= {};
    state.devices[deviceId].members[uid] = true;
    claim.used = true;
    return { state, result: claimed(state.devices[deviceId], uid, deviceId) };
  });
}

function claimed(device, uid, deviceId) {
  return device?.owner_uid === uid ? { deviceId } : { deviceId, canName: false };
}

function membersOf(state, deviceId) {
  const device = state.devices?.[deviceId];
  const members = new Set(Object.keys(device?.members || {}));
  if (device?.owner_uid) members.add(device.owner_uid);
  // Older client claims created only the reverse link under users.
  for (const [uid, user] of Object.entries(state.users || {})) {
    if (user.devices?.[deviceId]) members.add(uid);
  }
  return members;
}

async function leaveDevice(root, request, now = Date.now()) {
  const uid = await userUid(root, request);
  await rateLimit(root, uid, "leave", now);
  const { deviceId, action, newOwnerUid } = request.data || {};
  if (!validKey(deviceId) || !LEAVE_ACTIONS.has(action)) {
    throw new HttpsError("invalid-argument", "ตรวจสอบเครื่องและรายการที่เลือก");
  }
  if (action === "transfer" && (!validKey(newOwnerUid) || newOwnerUid === uid)) throw failed("not_member");
  const target = action === "transfer" ? newOwnerUid : null;
  const auditId = root.child("admin_audit").push().key;

  return changeAccount(root, (state) => {
    const device = state.devices?.[deviceId];
    const members = membersOf(state, deviceId);
    if (!members.delete(uid)) {
      const last = state.device_leave_receipts?.[uid]?.[deviceId];
      if (last && last.action === action && (last.target ?? null) === target && now - last.ts < LEAVE_RETRY_MS) {
        return { result: { ok: true, released: last.released } };
      }
      return { error: failed("not_member") };
    }

    const isOwner = device?.owner_uid === uid;
    if (isOwner && members.size) {
      if (action === "leave") return { error: failed("owner_has_members") };
      if (target && !members.has(target)) return { error: failed("not_member") };
    }

    const deleteForAll = isOwner && action === "deleteForAll";
    const released = deleteForAll || members.size === 0;
    members.add(uid);
    removeDeviceLinks(state, deviceId, deleteForAll ? members : [uid], released ? null : isOwner ? target : device?.owner_uid);

    state.admin_audit ??= {};
    const performed = released ? (deleteForAll ? "deleteForAll" : "release") : isOwner ? "transfer" : "leave";
    state.admin_audit[auditId] = { uid, action: performed, deviceId, ts: now };
    state.device_leave_receipts ??= {};
    state.device_leave_receipts[uid] ??= {};
    state.device_leave_receipts[uid][deviceId] = { action, ...(target ? { target } : {}), released, ts: now };
    return { state, result: { ok: true, released } };
  });
}

function memberCap(state, deviceId) {
  return state.admin_devices?.[deviceId]?.cap ?? 8;
}

function removeDeviceLinks(state, deviceId, removed, nextOwner) {
  const device = state.devices?.[deviceId];
  if (device) {
    if (nextOwner === null) {
      // the next household must not inherit these names
      delete device.meta?.name;
      delete device.meta?.room;
      delete device.owner_uid;
      delete device.members;
    } else {
      if (device.members) {
        for (const uid of removed) delete device.members[uid];
      }
      if (nextOwner) {
        device.owner_uid = nextOwner;
        device.members ??= {};
        device.members[nextOwner] ??= true;
      }
    }
  }
  for (const uid of removed) {
    const user = state.users?.[uid];
    if (user?.devices) delete user.devices[deviceId];
    if (user?.selected_device === deviceId) delete user.selected_device;
  }
}

module.exports = { claimDevice, leaveDevice, changeAccount, membersOf, memberCap, removeDeviceLinks, validKey,
  RATE_WINDOW_MS, RATE_MAX };
