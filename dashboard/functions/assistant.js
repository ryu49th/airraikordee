const C = require("./copy");
const line = require("./line");
const persona = require("./persona");
const guard = require("./guard");
const { buildContext, loadDeviceData } = require("./ai-context");

const ROOT = "ops/ai";
const PER_USER_PER_DAY = 15;
const DEFAULT_DAILY_CAP = 200;

const dayOf = (sec) => new Date((sec + 7 * 3600) * 1000).toISOString().slice(0, 10);   // daily quota resets at midnight in Bangkok

function createAssistant({ ref, lastChild, callModel, onStart, log, now }) {
  const read = async (path) => (await ref(path).get()).val();

  // each counter node holds only today's count, so old days do not pile up
  async function take(path, day, limit) {
    const r = await ref(path).transaction((c) => {
      const used = (c && c[day]) || 0;
      return used < limit ? { [day]: used + 1 } : undefined;
    });
    return r.committed;
  }
  const giveBack = (path, day) => ref(path)
    .transaction((c) => (c && c[day] > 0 ? { [day]: c[day] - 1 } : c))
    .catch((e) => log.error("ai count refund", e.message));

  // the failed flag tells ask to refund the user's daily quota
  async function generate(uid, deviceId, question, chatId) {
    const context = buildContext(await loadDeviceData(read, lastChild, uid, deviceId), now());
    onStart(chatId);
    const r = await callModel(persona.buildRequest(question, context));
    if (!r.ok) {
      log.error("llm", r.status);
      return { text: r.status === 429 ? C.T.aiResting : C.T.aiDown, failed: true };
    }
    const body = await r.json();
    if (guard.blocked(body)) {
      log.error("llm blocked", line.finishReason(body));
      return { text: C.T.aiOffTopic };
    }
    const raw = line.extractAnswer(body);
    const chosen = guard.chosenCommand(raw, question);
    if (chosen) return chosen.command ? { command: chosen.command } : { text: C.T.aiSuggest(chosen.suggest) };
    const checked = guard.checkAnswer(raw);
    if (checked.text) return { text: checked.text };
    log.error("llm answer rejected", checked.reject, line.finishReason(body));
    return { text: checked.reject === "off_topic" ? C.T.aiOffTopic : C.T.aiUnsure, failed: checked.reject === "empty" };
  }

  async function ask(lineUserId, uid, deviceId, question) {
    const [enabled, cap] = await Promise.all([read(ROOT + "/enabled"), read(ROOT + "/dailyCap")]);
    if (enabled === false) return C.T.aiResting;
    const day = dayOf(now());
    const mine = "aiUse/" + lineUserId;
    if (!(await take(mine, day, PER_USER_PER_DAY))) return C.T.quota(PER_USER_PER_DAY);
    let result;
    try {
      const everyone = Number.isInteger(cap) && cap >= 0 ? cap : DEFAULT_DAILY_CAP;
      result = (await take(ROOT + "/count", day, everyone))
        ? await generate(uid, deviceId, question, lineUserId)
        : { text: C.T.aiResting, failed: true };
    } catch (e) {
      log.error("llm", e.name);   // a parse error message can quote the model's answer
      result = { text: e.name === "TimeoutError" || e.name === "AbortError" ? C.T.aiSlow : C.T.aiDown, failed: true };
    }
    if (result.failed) await giveBack(mine, day);
    return result.command || result.text;
  }

  return { ask };
}

module.exports = { createAssistant, dayOf, PER_USER_PER_DAY, DEFAULT_DAILY_CAP };
