"""LLM in the air-cleaning loop: sensors -> Gemini -> fan speed advice -> decision.py -> Node 1 fan.

Every `period_s` this module gathers the latest readings (PM2.5 and the humidity-corrected value, temperature,
humidity, whether a person is in the room, mode, the dust cause, current fan % and rpm) and asks Gemini for a
fan speed and a louver mode. The answer is forced to JSON {fan_pct, louver, reason}. It publishes

  ab/gw/ai/fan {ts, fan_pct, louver, reason, model, inputs}

louver is one of LOUVER_MODES: swing (sweep up and down), up, down, stop (stay where it is). decision.py moves
the louver servo (tilt) accordingly, never at night, when switched off, while stopped or during a survey.

decision.py uses that fan % while it is fresh (`llm_fan_valid_s`) and falls back to its PM table otherwise, so a
lost connection, a slow answer or a refusal never leaves the fan without a rule. Safety stays in decision.py and
the firmware: the stop button, manual mode from the dashboard and the night cap always win, and the LLM may not go
more than `llm_fan_max_below` points under the PM table (it cannot starve the room when the air is dirty).

Nothing is asked while Node 1 is silent (no fresh telemetry) or the stop button is held. To stay inside the free
Gemini quota (the same key answers the survey photos) the loop checks every `check_s` but only calls Gemini when the
situation changed (PM2.5 moved by `pm_change` or more, a person came or left, the mode or the dust cause changed),
at most once per `period_s`, and anyway every `refresh_s`. In between it republishes its last advice with a new
ts, so decision.py keeps following it (worst case 720 calls a day, usually far fewer).

Key in .env: GEMINI_API_KEY (Google AI Studio). Model: `llm_fan.gemini_model` in config.yaml.

Run on the Jetson from gateway/:  python3 -m ai.llm_fan
One question, printed, no MQTT:   python3 -m ai.llm_fan --once '{"pm25": 42, "rh": 70, "person_present": true}'
"""
import json
import logging
import sys
import threading
import time

from common.protocol import (TOPIC_GW_AI_FAN, TOPIC_GW_CAUSE, TOPIC_GW_ENV, TOPIC_GW_STATE, TOPIC_GW_VISION,
                             TOPIC_NODE1_TELEMETRY, now_ts)

log = logging.getLogger("llm_fan")

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent"

DEFAULTS = {
    "check_s": 30,               # look at the readings this often (no API call unless something changed)
    "period_s": 120,             # at most one question per 120 s (free-tier quota is shared with cause_cloud)
    "refresh_s": 1800,           # ask again after this long even if nothing changed
    "pm_change": 3,              # µg/m³ of PM2.5 that counts as a change
    "error_wait_s": 600,         # after a failed call (quota used up, offline) wait this long before the next
    "timeout_s": 15,
    "stale_s": 30,               # Node 1 telemetry older than this: do not ask
    "gemini_model": "gemini-3.5-flash-lite",
}

LOUVER_MODES = ("swing", "up", "down", "stop")

SCHEMA = {
    "type": "OBJECT",
    "properties": {"fan_pct": {"type": "INTEGER"}, "louver": {"type": "STRING", "enum": list(LOUVER_MODES)},
                   "reason": {"type": "STRING"}},
    "required": ["fan_pct", "louver", "reason"],
}

PROMPT = """You control the fan of a small home air purifier (HEPA filter, 140 mm fan) and its louver (air direction). Pick \
the fan speed and the louver mode for the next minute from these live readings (null = sensor not available):

%s

Guidelines:
- table_fan_pct is the owner's fan table for the current PM2.5 (pm25_corrected). Stay close to it: choose \
between table_fan_pct - 20 and table_fan_pct + 15 (values outside are clipped). Go above it only for a reason \
(rising PM, an active dust cause), below it only for quiet with a person present or at night.
- Clean air matters most. PM2.5 (µg/m³): <=15 good, 15-35 moderate, >35 unhealthy for sensitive people.
- A person in the room hears the fan: when the air is good, stay quiet (20-35). At night (mode "night") prefer quiet \
unless PM is unhealthy.
- Nobody in the room and good air: 20-30 keeps the air moving at low power.
- A known dust cause (cooking, smoke, outdoor) that is still active justifies extra airflow.
- PM2.5 unknown: decide from the other readings; 40-50 is a safe middle.
- Do not change the speed for small reading changes; keep near current_fan_pct unless there is a reason.

Louver (current_louver is the mode now):
- "swing": sweeps up and down, spreads clean air around the room. Good when PM2.5 is above the good range or \
nobody is in the room.
- "up": blows over people's heads. A person is present and the air is good: no draft on them.
- "down": blows low, for dust near the floor (cleaning, sweeping).
- "stop": keeps the louver still and silent. Good air and nothing to gain from moving air around.
- Keep current_louver unless there is a reason to change it.

fan_pct: integer 0-100. louver: swing, up, down or stop. reason: one short English sentence (max 15 words) \
explaining both choices."""


def build_inputs(node1, env, state, vision, cause):
    """The readings the LLM sees. Each argument is the latest message (dict) or None."""
    node1, env, state, vision, cause = (m or {} for m in (node1, env, state, vision, cause))
    return {
        "pm25": node1.get("pm25"),
        "pm25_corrected": state.get("pm25_corrected"),
        "pm10": node1.get("pm10"),
        "temp_c": env.get("temp_c"),
        "rh": env.get("rh"),
        "person_present": vision.get("person_present") if vision else None,
        "mode": state.get("mode"),
        "dust_cause": cause.get("cause"),
        "current_fan_pct": node1.get("fan_pct"),
        "current_louver": state.get("louver"),
        "table_fan_pct": state.get("fan_rule_pct"),
        "fan_rpm": node1.get("fan_rpm"),
        "local_time": time.strftime("%H:%M"),
    }


def build_request(inputs):
    return {
        "contents": [{"role": "user", "parts": [{"text": PROMPT % json.dumps(inputs, ensure_ascii=False)}]}],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": SCHEMA,
                             "maxOutputTokens": 256},
    }


def parse_response(body):
    """generateContent JSON -> (fan_pct 0-100, reason, louver mode or None) or None."""
    if (body.get("promptFeedback") or {}).get("blockReason"):
        return None
    for cand in body.get("candidates") or []:
        parts = (cand.get("content") or {}).get("parts") or []
        text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        try:
            data = json.loads(text)
            pct = int(round(float(data["fan_pct"])))
        except (ValueError, KeyError, TypeError):
            continue
        louver = data.get("louver") if data.get("louver") in LOUVER_MODES else None
        return max(0, min(100, pct)), str(data.get("reason") or "").strip()[:160], louver
    return None


class GeminiFan(object):
    def __init__(self, api_key, cfg, session=None):
        self.api_key = api_key
        self.c = cfg
        self.session = session

    def ask(self, inputs):
        """inputs -> (fan_pct, reason). Raises RuntimeError on any failure."""
        if not self.api_key:
            raise RuntimeError("GEMINI_API_KEY not set")
        if self.session is None:
            import requests
            self.session = requests.Session()
        try:
            r = self.session.post(GEMINI_URL % self.c["gemini_model"], json=build_request(inputs),
                                  headers={"x-goog-api-key": self.api_key, "content-type": "application/json"},
                                  timeout=float(self.c["timeout_s"]))
            body = r.json()
        except Exception as e:
            raise RuntimeError("Gemini unreachable: %s" % type(e).__name__)
        if r.status_code != 200:
            err = (body.get("error") or {}) if isinstance(body, dict) else {}
            raise RuntimeError("Gemini error %s: %s" % (r.status_code, str(err.get("message", ""))[:160]))
        answer = parse_response(body)
        if answer is None:
            raise RuntimeError("Gemini answer unusable")
        return answer


class LlmFan(object):
    """Collects the readings and publishes the LLM's fan advice. `llm.ask(inputs)` is injectable for tests."""

    def __init__(self, cfg, mqtt, llm, clock=time.time):
        c = dict(DEFAULTS)
        c.update((cfg or {}).get("llm_fan") or {})
        self.c = c
        self.mqtt = mqtt
        self.llm = llm
        self.clock = clock
        self._lock = threading.Lock()
        self.latest = {}          # name -> (time received, message)
        self.stats = {"asked": 0, "published": 0, "reused": 0, "failed": 0, "skipped": 0}
        self.last = None          # last published advice
        self._asked_at = None     # when Gemini was last asked
        self._asked_with = None   # the inputs it was asked with
        self._retry_at = 0.0      # no call before this (after a failure)

    def start(self):
        for topic, name in ((TOPIC_NODE1_TELEMETRY, "node1"), (TOPIC_GW_ENV, "env"), (TOPIC_GW_STATE, "state"),
                            (TOPIC_GW_VISION, "vision"), (TOPIC_GW_CAUSE, "cause")):
            self.mqtt.subscribe(topic, self._keeper(name), qos=0)

    def _keeper(self, name):
        def handler(topic, msg):
            with self._lock:
                self.latest[name] = (self.clock(), msg)
        return handler

    def _get(self, name, max_age):
        with self._lock:
            item = self.latest.get(name)
        if item is None or self.clock() - item[0] > max_age:
            return None
        return item[1]

    def _changed(self, inputs):
        """Why to ask Gemini now, or None to reuse the last answer."""
        old = self._asked_with
        if old is None:
            return "first"
        pm = lambda d: d["pm25_corrected"] if d["pm25_corrected"] is not None else d["pm25"]
        if (pm(inputs) is None) != (pm(old) is None) or (
                pm(inputs) is not None and abs(float(pm(inputs)) - float(pm(old))) >= float(self.c["pm_change"])):
            return "pm"
        for key in ("person_present", "mode", "dust_cause"):
            if inputs[key] != old[key]:
                return key
        if self.clock() - self._asked_at >= float(self.c["refresh_s"]):
            return "refresh"
        return None

    def step(self):
        """Ask (if something changed) or republish the last advice. Returns the published message or None.
        Never raises."""
        node1 = self._get("node1", float(self.c["stale_s"]))
        if node1 is None or node1.get("button") or node1.get("power") is False:
            self.stats["skipped"] += 1
            return None
        inputs = build_inputs(node1, self._get("env", 300), self._get("state", 30), self._get("vision", 60),
                              self._get("cause", 1800))
        now = self.clock()
        why = self._changed(inputs)
        too_soon = self._asked_at is not None and now - self._asked_at < float(self.c["period_s"])
        if now < self._retry_at or (self.last is None and too_soon):
            self.stats["skipped"] += 1                          # still waiting after a failure: no call
            return None
        if self.last is not None and (why is None or too_soon):
            msg = dict(self.last, ts=now_ts(), reused=True)     # keep decision.py's copy fresh, no API call
            self.mqtt.publish(TOPIC_GW_AI_FAN, msg, qos=0)
            self.stats["reused"] += 1
            return msg
        self.stats["asked"] += 1
        self._asked_at = now
        try:
            answer = self.llm.ask(inputs)
            pct, reason = answer[0], answer[1]
            louver = answer[2] if len(answer) > 2 else None
        except Exception as e:
            self.stats["failed"] += 1
            self._retry_at = now + float(self.c["error_wait_s"])
            log.warning("no fan advice (next try in %ss): %s", self.c["error_wait_s"], e)
            return None
        self._asked_with = inputs
        msg = {"ts": now_ts(), "fan_pct": pct, "louver": louver, "reason": reason, "model": self.c["gemini_model"],
               "inputs": inputs,
               "asked_because": why}
        self.mqtt.publish(TOPIC_GW_AI_FAN, msg, qos=0)
        self.stats["published"] += 1
        if not self.last or self.last["fan_pct"] != pct or self.last.get("louver") != louver:
            log.info("fan advice %d%%, louver %s (%s; PM2.5 %s, person %s): %s", pct, louver, why,
                     inputs["pm25_corrected"] or inputs["pm25"], inputs["person_present"], reason)
        self.last = msg
        return msg

    def run(self, stop):
        stop.wait(5)              # let the first readings arrive
        while not stop.is_set():
            self.step()
            stop.wait(float(self.c["check_s"]))


def main():
    from common.config import load_config, secret

    cfg = load_config()
    c = dict(DEFAULTS)
    c.update(cfg.get("llm_fan") or {})
    llm = GeminiFan(secret("GEMINI_API_KEY") or secret("GOOGLE_API_KEY"), c)

    if "--once" in sys.argv:
        raw = sys.argv[sys.argv.index("--once") + 1] if len(sys.argv) > sys.argv.index("--once") + 1 else "{}"
        given = json.loads(raw)
        inputs = build_inputs({"pm25": given.get("pm25"), "fan_pct": given.get("fan_pct", 40)},
                              {"rh": given.get("rh"), "temp_c": given.get("temp_c")},
                              {"mode": given.get("mode", "idle"), "pm25_corrected": given.get("pm25")},
                              {"person_present": given.get("person_present")}, {"cause": given.get("cause")})
        print(json.dumps(inputs, ensure_ascii=False))
        print(llm.ask(inputs))
        return

    from common.logging_setup import setup_logging
    from common.mqtt_client import MqttClient
    from common.service import run_until_signal

    setup_logging("llm_fan", cfg)
    client = MqttClient("llm_fan", cfg)
    fan = LlmFan(cfg, client, llm)
    fan.start()
    client.start(wait=False)
    stop = threading.Event()
    worker = threading.Thread(target=fan.run, args=(stop,), name="llm_fan")
    worker.daemon = True
    worker.start()
    log.info("llm_fan running (%s; checks every %ss, asks on a change, at most every %ss)", c["gemini_model"],
             c["check_s"], c["period_s"])
    try:
        run_until_signal(lambda: log.info("stats %s", fan.stats), tick_s=300)
    finally:
        stop.set()
        worker.join(2)
        client.stop()


if __name__ == "__main__":
    main()
