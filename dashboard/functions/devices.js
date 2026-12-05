function activeDevice(user) {
  const devices = user?.devices || {};
  const selected = user?.selected_device;
  if (typeof selected === "string" && Object.hasOwn(devices, selected)) return selected;
  return Object.keys(devices).sort()[0] ?? null;
}

async function activeDeviceOf(uid, read) {
  return activeDevice(await read("users/" + uid));
}

async function sendAlertToMembers(read, send, deviceId, message) {
  const links = Object.entries((await read("lineLinks")) || {});
  await Promise.all(links.map(async ([lineUserId, { uid }]) => {
    if (await read("users/" + uid + "/devices/" + deviceId)) await send(lineUserId, message);
  }));
}

module.exports = { activeDevice, activeDeviceOf, sendAlertToMembers };
