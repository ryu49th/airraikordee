function activeDevice(user) {
  const devices = user?.devices || {};
  const selected = user?.selected_device;
  if (typeof selected === "string" && Object.hasOwn(devices, selected)) return selected;
  return Object.keys(devices).sort()[0] ?? null;
}

async function activeDeviceOf(uid, read) {
  return activeDevice(await read("users/" + uid));
}

module.exports = { activeDevice, activeDeviceOf };
