import json

from ai.llm_fan import LlmFan, build_inputs, build_request, parse_response
from common.protocol import TOPIC_GW_AI_FAN, TOPIC_GW_ENV, TOPIC_GW_VISION, TOPIC_NODE1_TELEMETRY
from conftest import FakeMqtt


class Clock(object):
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class FakeLlm(object):
    def __init__(self, answer=(60, "PM is moderate"), fail=False):
        self.answer, self.fail, self.seen = answer, fail, []

    def ask(self, inputs):
        self.seen.append(inputs)
        if self.fail:
            raise RuntimeError("offline")
        return self.answer


def make(**kw):
    clock, mqtt, llm = Clock(), FakeMqtt(), FakeLlm(**kw)
    fan = LlmFan({}, mqtt, llm, clock)
    fan.start()
    return fan, mqtt, llm, clock


def test_asks_with_live_readings_and_publishes():
    fan, mqtt, llm, clock = make()
    mqtt.deliver(TOPIC_NODE1_TELEMETRY, {"pm25": 42, "fan_pct": 40, "button": False})
    mqtt.deliver(TOPIC_GW_ENV, {"temp_c": 30.5, "rh": 70})
    mqtt.deliver(TOPIC_GW_VISION, {"person_present": True})
    msg = fan.step()
    assert msg["fan_pct"] == 60 and mqtt.on(TOPIC_GW_AI_FAN) == [msg]
    seen = llm.seen[0]
    assert seen["pm25"] == 42 and seen["rh"] == 70 and seen["person_present"] is True and seen["current_fan_pct"] == 40


def test_no_question_without_node1_or_while_stop_is_held():
    fan, mqtt, llm, clock = make()
    assert fan.step() is None and llm.seen == []               # Node 1 never talked
    mqtt.deliver(TOPIC_NODE1_TELEMETRY, {"pm25": 10, "button": True})
    assert fan.step() is None and llm.seen == []               # stop button held
    mqtt.deliver(TOPIC_NODE1_TELEMETRY, {"pm25": 10, "button": False})
    clock.t += 60                                              # telemetry went stale
    assert fan.step() is None and llm.seen == []


def test_failure_publishes_nothing():
    fan, mqtt, llm, clock = make(fail=True)
    mqtt.deliver(TOPIC_NODE1_TELEMETRY, {"pm25": 10})
    assert fan.step() is None and mqtt.on(TOPIC_GW_AI_FAN) == [] and fan.stats["failed"] == 1


def test_request_and_response_parsing():
    inputs = build_inputs({"pm25": None}, None, None, None, None)
    assert inputs["pm25"] is None and inputs["person_present"] is None
    body = build_request(inputs)
    assert body["generationConfig"]["responseSchema"]["required"] == ["fan_pct", "louver", "reason"]
    ok = {"candidates": [{"content": {"parts": [{"text": json.dumps({"fan_pct": 130.4, "reason": "smoky"})}]}}]}
    assert parse_response(ok) == (100, "smoky", None)          # clamped to 0..100; no louver given
    up = {"candidates": [{"content": {"parts": [{"text": json.dumps({"fan_pct": 30, "louver": "up", "reason": "r"})}]}}]}
    assert parse_response(up) == (30, "r", "up")
    assert parse_response({"candidates": [{"content": {"parts": [{"text": "not json"}]}}]}) is None
    assert parse_response({"promptFeedback": {"blockReason": "SAFETY"}}) is None


def test_asks_only_when_something_changed_and_at_most_every_period_s():
    fan, mqtt, llm, clock = make()
    tele = lambda pm: mqtt.deliver(TOPIC_NODE1_TELEMETRY, {"pm25": pm, "fan_pct": 40, "button": False})
    tele(20)
    assert fan.step()["asked_because"] == "first" and len(llm.seen) == 1
    clock.t += 30
    tele(21)                                                   # small change: reuse, but publish fresh
    msg = fan.step()
    assert msg["reused"] and msg["fan_pct"] == 60 and len(llm.seen) == 1 and len(mqtt.on(TOPIC_GW_AI_FAN)) == 2
    clock.t += 30
    tele(30)                                                   # real change, but only 60 s since the last ask
    assert fan.step()["reused"] and len(llm.seen) == 1
    clock.t += 60
    tele(30)
    assert fan.step()["asked_because"] == "pm" and len(llm.seen) == 2
    clock.t += 130
    tele(30)
    mqtt.deliver(TOPIC_GW_VISION, {"person_present": True})    # someone came in
    assert fan.step()["asked_because"] == "person_present" and len(llm.seen) == 3
    for _ in range(59):                                        # 30 min of nothing new: reuse
        clock.t += 30
        tele(30)
        mqtt.deliver(TOPIC_GW_VISION, {"person_present": True})
        fan.step()
    assert len(llm.seen) == 3
    clock.t += 30
    tele(30)
    mqtt.deliver(TOPIC_GW_VISION, {"person_present": True})
    assert fan.step()["asked_because"] == "refresh" and len(llm.seen) == 4


def test_waits_error_wait_s_after_a_failure():
    fan, mqtt, llm, clock = make(fail=True)
    for _ in range(19):                                        # 9.5 min of 30 s checks: one call only
        mqtt.deliver(TOPIC_NODE1_TELEMETRY, {"pm25": 10})
        fan.step()
        clock.t += 30
    assert len(llm.seen) == 1
    clock.t += 30
    mqtt.deliver(TOPIC_NODE1_TELEMETRY, {"pm25": 10})
    fan.step()
    assert len(llm.seen) == 2
