import pytest

from common.protocol import TOPIC_GW_ALERT, TOPIC_GW_ENV
from conftest import FakeMqtt
from sensors.dht11_reader import Dht11Reader, make_env_msg, parse_output


def test_parse_ok():
    assert parse_output("OK 26.4 54.7\n") == (26.4, 54.7)


def test_parse_skips_noise_before_ok():
    assert parse_output("idle level 1\ntry 1: ...\nOK 25.0 60.0\n") == (25.0, 60.0)


def test_parse_fail_and_empty():
    with pytest.raises(ValueError, match="no valid frame"):
        parse_output("FAIL no valid frame (check DATA wire / sensor)\n")
    with pytest.raises(ValueError):
        parse_output("")


def test_parse_rejects_out_of_range():
    with pytest.raises(ValueError, match="out of range"):
        parse_output("OK 26.4 140.0\n")


def test_env_msg():
    assert make_env_msg(26.44, 54.66, ts=5, temp_offset_c=-1.0) == {
        "ts": 5, "temp_c": 25.4, "rh": 54.7, "pressure_hpa": None}


def outputs(*texts):
    it = iter(texts)

    def runner(cfg):
        t = next(it)
        if isinstance(t, Exception):
            raise t
        return t
    return runner


def test_publishes_and_alerts_once_then_recovers():
    mqtt = FakeMqtt()
    fails = ["FAIL no valid frame\n"] * 6
    r = Dht11Reader({"dht11": {"fail_alert_after": 3}}, mqtt,
                    runner=outputs("OK 26.0 55.0\n", *fails, "OK 26.5 56.0\n"))
    assert r.step()["temp_c"] == 26.0
    for _ in fails:
        assert r.step() is None
    alerts = mqtt.on(TOPIC_GW_ALERT)
    assert len(alerts) == 1
    assert alerts[0]["level"] == "warn" and alerts[0]["type"] == "sensor_fail" and alerts[0]["title"]
    assert r.step()["rh"] == 56.0
    assert [m["temp_c"] for m in mqtt.on(TOPIC_GW_ENV)] == [26.0, 26.5]


def test_helper_errors_never_raise():
    mqtt = FakeMqtt()
    r = Dht11Reader({}, mqtt, runner=outputs(OSError("no such file"), TimeoutError("slow")))
    assert r.step() is None and r.step() is None
    assert mqtt.on(TOPIC_GW_ENV) == []


def test_flapping_sensor_alerts_once_per_cooldown():
    mqtt, clock = FakeMqtt(), [0.0]
    ok, bad = "OK 26.0 55.0\n", "FAIL no valid frame\n"
    r = Dht11Reader({"dht11": {"fail_alert_after": 2, "alert_cooldown_s": 600}}, mqtt,
                    runner=outputs(bad, bad, ok, bad, bad, bad, ok), clock=lambda: clock[0])
    for _ in range(5):
        r.step()
    assert len([p for p in mqtt.published if p[0] == TOPIC_GW_ALERT]) == 1
    clock[0] = 601.0
    r.step()
    r.step()
    assert len([p for p in mqtt.published if p[0] == TOPIC_GW_ALERT]) == 2
