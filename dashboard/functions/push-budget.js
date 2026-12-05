const ROOT = "ops/linePush";
const DEFAULT_CAP = 250;
const DEFAULT_DAILY_CAP = 50;
const CRIT_RESERVE = 50;
const DAY_S = 24 * 3600;
const WINDOW_S = { pm_high: 3600, filter_clogged: DAY_S, node_offline: DAY_S, sensor_fail: 6 * 3600, uart_fail: 3600, charge_cut_temp: 3600, charge_fault: 3600, battery_low: 6 * 3600 };
const RECOVERED_AFTER_S = 5 * 60;

const dayKey = (sec) => new Date((sec + 7 * 3600) * 1000).toISOString().slice(0, 10);
const monthKey = (sec) => dayKey(sec).slice(0, 7);
const count = (x) => (Number.isInteger(x) && x >= 0 ? x : null);

function createPushBudget({ ref, lineGet, send, log, now }) {
  const read = async (path) => (await ref(path).get()).val();
  const add = (path, n) => ref(path).transaction((c) => (c || 0) + n);

  const releaseCount = (path) => ref(path).transaction((c) => (c === null ? null : Math.max(0, c - 1)))
    .catch((e) => log.error("line push release", e.message));

  async function settings() {
    const [enabled, cap, dailyCap] = await Promise.all(["enabled", "monthlyCap", "dailyCap"]
      .map((field) => read(ROOT + "/" + field)));
    return { enabled: enabled !== false, cap: count(cap) ?? DEFAULT_CAP, dailyCap: count(dailyCap) ?? DEFAULT_DAILY_CAP };
  }

  async function lineUsage() {
    const get = (path) => Promise.resolve().then(() => lineGet(path)).catch(() => null);
    const [quota, consumption] = await Promise.all([get("message/quota"), get("message/quota/consumption")]);
    return {
      limit: quota && quota.type === "limited" ? count(quota.value) : null,
      used: count(consumption && consumption.totalUsage) ?? 0,
    };
  }

  const skip = (reason, month = monthKey(now())) =>
    add(ROOT + "/skipped/" + month + "/" + reason, 1).catch((e) => log.error("line push skip count", e.message));

  async function logStop(reason, month, limit) {
    const r = await ref(ROOT + "/stopLogged/" + month + "/" + reason).transaction((c) => (c ? undefined : now()));
    if (r.committed) log.warn(reason === "cap" ? "LINE push stopped: monthly cap reached" : "LINE push stopped for non-critical messages: the rest is reserved for critical ones", { month, limit });
  }

  // one session per event: LINE's own numbers are read once however many recipients there are
  function session(critical) {
    let usage;
    return async function push(to, message) {
      const day = dayKey(now());
      const month = day.slice(0, 7);
      const path = ROOT + "/count/" + month;
      const dailyPath = ROOT + "/dayCount/" + day;
      let dailyReserved = false;
      let monthlyReserved = false;
      let sent = false;
      try {
        const { enabled, cap, dailyCap } = await settings();
        if (!enabled) { await skip("disabled", month); return false; }
        const daily = await ref(dailyPath).transaction((c) => {
          const used = count(c) ?? 0;
          return critical || used < dailyCap ? used + 1 : undefined;
        });
        if (!daily.committed) { await skip("daily", month); return false; }
        dailyReserved = true;
        const line = await (usage ??= lineUsage());
        const limit = Math.min(cap, line.limit ?? cap);
        const stopAt = critical ? limit : limit - CRIT_RESERVE;
        // storing the higher figure keeps concurrent reservations from all passing on the same LINE reading
        const r = await ref(path).transaction((c) => {
          const used = Math.max(c || 0, line.used);
          return used < stopAt ? used + 1 : undefined;
        });
        if (!r.committed) {
          const reason = Math.max((await read(path)) || 0, line.used) >= limit ? "cap" : "reserve";
          await skip(reason, month);
          await logStop(reason, month, limit);
          return false;
        }
        monthlyReserved = true;
        sent = (await send(to, message)) === true;
        return sent;
      } catch (e) {
        log.error(monthlyReserved ? "line push" : "line push budget", e.message);
        return false;
      } finally {
        if (!sent) await Promise.all([
          dailyReserved && releaseCount(dailyPath),
          monthlyReserved && releaseCount(path),
        ]);
      }
    };
  }

  function recovered(type, last, health) {
    if (!health) return false;
    if (type === "node_offline") {
      const seen = [health.node1_last_seen, health.node2_last_seen].filter((t) => typeof t === "number");
      // the margin stops a flapping node from counting as recovered each time it drops
      return seen.length > 0 && Math.min(...seen) > last.ts + RECOVERED_AFTER_S;
    }
    if (type !== "filter_clogged") return false;
    return typeof health.filter_hours === "number" && typeof last.filterHours === "number" && health.filter_hours < last.filterHours;
  }

  // resolves to null when this alert repeats a recent one, otherwise to a function that gives the window back
  async function claim(deviceId, type, id) {
    if (!Object.hasOwn(WINDOW_S, type)) return async () => {};
    const [health, resetTs] = type === "pm_high" ? [null, null] : await Promise.all([
      read("devices/" + deviceId + "/health"),
      type === "filter_clogged" ? read("devices/" + deviceId + "/config/filter_reset_ts") : null,
    ]);
    const at = now();
    const node = ref(ROOT + "/dedupe/" + deviceId + "/" + type);
    const mine = { ts: at, id };
    if (type === "filter_clogged" && typeof health?.filter_hours === "number") mine.filterHours = health.filter_hours;
    const r = await node.transaction((last) => {
      const open = last && at - last.ts < WINDOW_S[type] && !recovered(type, last, health) && !(typeof resetTs === "number" && resetTs > last.ts);
      return open ? undefined : mine;
    });
    if (!r.committed) return null;
    return () => node.transaction((c) => (c === null || c.id === id ? null : undefined));
  }

  return { session, claim, skip, settings };
}

module.exports = { createPushBudget, monthKey, DEFAULT_CAP, DEFAULT_DAILY_CAP, CRIT_RESERVE };
