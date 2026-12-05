const line = require("./line");
const { sendAlertToMembers } = require("./devices");

async function deliverAlert({ val, budget, now }, deviceId, key, a, buildMessage) {
  if (!a || typeof a.title !== "string" || !line.isFresh(a, now())) return;
  if ((await val("devices/" + deviceId + "/config/notify/line/enabled")) === false) return;
  const critical = line.alertLevel(a) === "crit";
  if (!critical && line.snoozed(await val("devices/" + deviceId + "/config/notify/line/snooze_until"), now())) return;
  // reads every link: fine for a handful of users; add a device -> users index if that grows
  const skipAll = (reason) => sendAlertToMembers(val, () => budget.skip(reason), deviceId);
  if (!(await budget.settings()).enabled) return skipAll("disabled");
  const release = await budget.claim(deviceId, a.type, key);
  if (!release) return skipAll("dedupe");
  let delivered = false;
  try {
    const message = await buildMessage();
    const push = budget.session(critical);
    await sendAlertToMembers(val, async (to, m) => { if (await push(to, m)) delivered = true; }, deviceId, message);
  } finally {
    if (!delivered) await release();
  }
}

module.exports = { deliverAlert };
