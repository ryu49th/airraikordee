import random

from brain.decision import Brain, correct_pm, fan_from_table, in_window, minutes_of_day
from common.protocol import (TOPIC_GW_CONFIG, TOPIC_GW_ENV, TOPIC_GW_HEALTH, TOPIC_GW_STATE, TOPIC_GW_VISION,
                             TOPIC_NODE1_CMD, TOPIC_NODE1_TELEMETRY, TOPIC_NODE2_CMD, TOPIC_NODE2_TELEMETRY)
from conftest import FakeMqtt

TABLE = [[15, 25], [35, 45], [55, 70], [100000, 100]]


class Clock(object):
    def __init__(self):
        self.t = 1794384000.0
        self.minute = 12 * 60  # noon, local time

    def __call__(self):
        return self.t


def make(cfg=None):
    clock = Clock()
    mqtt = FakeMqtt()
    b = Brain({"decision": cfg or {}}, mqtt, clock=clock, local_minutes=lambda t: clock.minute)
    return b, mqtt, clock


def cmds(mqtt, name):
    return [m for m in mqtt.on(TOPIC_NODE1_CMD) if m.get("cmd") == name]


def charge(mqtt):
    return [m["charge_allowed"] for m in mqtt.on(TOPIC_NODE2_CMD)]


def node1(b, pm25=10, **kw):
    msg = {"pm25": pm25, "pan_deg": 0.0, "tilt_deg": 0.0, "batt_temp_c": 30.0, "button": False}
    msg.update(kw)
    b.on_node1(TOPIC_NODE1_TELEMETRY, msg)


def person(b, pan_err=0.0, tilt_err=0.0, surveying=False):
    b.on_vision(TOPIC_GW_VISION, {"persons": [{"pan_err_deg": pan_err, "tilt_err_deg": tilt_err}],
                                  "person_present": True, "surveying": surveying})


def nobody(b, surveying=False):
    b.on_vision(TOPIC_GW_VISION, {"persons": [], "person_present": False, "surveying": surveying})


def alerts(state):
    return [a["type"] for a in state["alerts"]]


# --- pure helpers ----------------------------------------------------------------------------------------

def test_humidity_correction_and_fan_table():
    assert correct_pm(40, None, 0.5) == 40 and correct_pm(40, 55, 0.5) == 40
    assert correct_pm(48, 100, 0.5) == 32.0          # rh 100: divide by 1.5
    assert [fan_from_table(pm, TABLE) for pm in (5, 15, 15.1, 35, 50, 56, 900)] == [25, 25, 45, 45, 70, 100, 100]


def test_night_window_crosses_midnight():
    s, e = minutes_of_day("22:00"), minutes_of_day("06:00")
    assert in_window(23 * 60, s, e) and in_window(3 * 60, s, e) and not in_window(12 * 60, s, e)
    assert not in_window(6 * 60, s, e) and in_window(13 * 60, minutes_of_day("13:00"), minutes_of_day("14:00"))


# --- fan (AIR-13) ----------------------------------------------------------------------------------------

def test_fan_follows_corrected_pm_and_resends():
    b, mqtt, clock = make()
    node1(b, pm25=10)
    b.step()
    node1(b, pm25=48)
    b.on_env(TOPIC_GW_ENV, {"rh": 100})              # 48 / 1.5 = 32 -> 45 %
    b.step()
    b.step()
    assert [c["pct"] for c in cmds(mqtt, "fan")] == [25, 45]
    assert mqtt.on(TOPIC_GW_STATE)[-1]["pm25_corrected"] == 32.0
    clock.t += 61
    node1(b, pm25=48)
    b.step()
    assert [c["pct"] for c in cmds(mqtt, "fan")] == [25, 45, 45]  # resent: Node 1 may have reset


def test_night_caps_the_fan_and_manual_mode_sends_nothing():
    b, mqtt, clock = make()
    clock.minute = 23 * 60
    node1(b, pm25=80)
    state = b.step()
    assert state["mode"] == "night" and cmds(mqtt, "fan")[-1]["pct"] == 35

    b, mqtt, clock = make()
    b.on_config(TOPIC_GW_CONFIG, {"fan_mode": "manual", "manual_fan_pct": 60, "night_start": "01:00",
                                  "night_end": "02:00"})
    node1(b, pm25=80)
    state = b.step()
    assert cmds(mqtt, "fan") == [] and state["fan_pct"] == 60 and state["mode"] != "night"


def test_stop_button_blocks_commands_and_raises_an_alert():
    b, mqtt, _ = make()
    node1(b, pm25=80, button=True)
    person(b, pan_err=30)
    state = b.step()
    assert mqtt.on(TOPIC_NODE1_CMD) == [] and alerts(state) == ["stop_pressed"]


def test_disabling_night_inside_the_window_restores_auto_fan_and_aim():
    b, mqtt, clock = make()
    clock.minute = 23 * 60
    node1(b, pm25=80)
    person(b, pan_err=30)
    assert b.step()["mode"] == "night"
    assert cmds(mqtt, "aim") == []

    b.on_config(TOPIC_GW_CONFIG, {"night_enabled": False})
    assert b.step()["mode"] == "aim_person"
    assert cmds(mqtt, "fan")[-1]["pct"] == 100
    assert cmds(mqtt, "aim")[-1]["pan_deg"] == 10

    b.on_config(TOPIC_GW_CONFIG, {"night_enabled": True})
    assert b.step()["mode"] == "night"
    assert cmds(mqtt, "fan")[-1]["pct"] == 35


def test_stale_pm_leaves_the_fan_alone():
    b, mqtt, clock = make()
    node1(b, pm25=80)
    b.step()
    clock.t += 31
    state = b.step()
    assert len(cmds(mqtt, "fan")) == 1 and state["pm25_corrected"] is None


# --- modes and aiming (AIR-14) ----------------------------------------------------------------------------

def test_aim_person_with_deadband_and_max_step():
    b, mqtt, _ = make()
    node1(b, pan_deg=40.0, tilt_deg=0.0)
    person(b, pan_err=2.0, tilt_err=1.0)             # inside the deadband
    assert b.step()["mode"] == "aim_person" and cmds(mqtt, "aim") == []
    person(b, pan_err=-30.0, tilt_err=5.0)
    b.step()
    aim = cmds(mqtt, "aim")[-1]
    assert (aim["pan_deg"], aim["tilt_deg"]) == (30.0, 4.0)   # max 10 deg step, gain 0.8 on tilt


def test_survey_mode_does_not_aim():
    b, mqtt, _ = make()
    node1(b)
    person(b, pan_err=30, surveying=True)
    assert b.step()["mode"] == "survey" and cmds(mqtt, "aim") == []


def test_idle_after_ten_minutes_centres_the_head_once():
    b, mqtt, clock = make()
    node1(b, pan_deg=90.0)
    person(b, pan_err=0.5)
    b.step()
    for _ in range(3):
        clock.t += 300
        node1(b, pan_deg=90.0)
        nobody(b)
        state = b.step()
    assert state["mode"] == "idle"
    assert [(a["pan_deg"], a["tilt_deg"]) for a in cmds(mqtt, "aim")] == [(0.0, 0.0)]
    assert state["target"] == {"pan_deg": 0.0, "tilt_deg": 0.0}


# --- charging (AIR-15) --------------------------------------------------------------------------------------

def test_charge_allowed_rules():
    b, mqtt, clock = make()
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": True, "mode": "DOCKED"})
    node1(b, batt_temp_c=None)
    person(b)
    b.step()
    assert b.charge_reason == "battery temperature unknown"
    node1(b, batt_temp_c=31.0)
    b.step()
    node1(b, batt_temp_c=46.0)
    state = b.step()
    assert charge(mqtt) == [False, True, False] and "charge_cut_temp" in alerts(state)
    node1(b, batt_temp_c=40.0)
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": False})
    state = b.step()
    assert charge(mqtt)[-1] is False and b.charge_reason == "not docked"
    assert "charge_cut_temp" in alerts(state)
    clock.t += 30
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": False})
    assert "charge_cut_temp" not in alerts(b.step())


def test_charge_alert_hysteresis_with_immediate_cutoff():
    b, mqtt, clock = make()
    person(b)
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"plugged": True, "batt_temp_c": 26.7, "mode": "FIELD_TEST"})
    node1(b, batt_temp_c=44.5)
    b.step()
    node1(b, batt_temp_c=45)
    (first,) = b.step()["alerts"]
    assert charge(mqtt) == [True, False]

    for temp in (44.9, None, 45):
        clock.t += 10
        node1(b, batt_temp_c=temp)
        (current,) = b.step()["alerts"]
        assert current["since"] == first["since"]
    assert charge(mqtt) == [True, False, True, False]

    clock.t += 1
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"plugged": True})
    node1(b, batt_temp_c=43)
    assert "charge_cut_temp" in alerts(b.step())
    clock.t += 30
    node1(b, batt_temp_c=43)
    assert "charge_cut_temp" not in alerts(b.step())


def test_refresh_every_30_s():
    b, mqtt, clock = make()
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": True})
    node1(b)
    person(b)
    for _ in range(61):
        b.step()
        clock.t += 1
        node1(b)
        b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": True})
    assert charge(mqtt) == [True, True, True]


def test_confirm_present_counts_as_attended():
    b, mqtt, clock = make()
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": True})
    node1(b)
    b.on_ui_cmd(None, {"cmd": "confirm_present"})
    b.step()
    assert charge(mqtt) == [True] and b.mode == "idle"  # an app confirm does not aim the head


# --- alerts ---------------------------------------------------------------------------------------------------

def test_pm_high_after_ten_minutes_and_hysteresis():
    b, mqtt, clock = make()
    for _ in range(9):
        node1(b, pm25=60)
        assert "pm_high" not in alerts(b.step())
        clock.t += 60
    clock.t += 60
    node1(b, pm25=60)
    state = b.step()
    assert "pm_high" in alerts(state) and state["alerts"][0]["level"] == "warn"
    node1(b, pm25=33)                                 # below 35 but above 90 %: stays on
    assert "pm_high" in alerts(b.step())
    node1(b, pm25=30)
    assert "pm_high" not in alerts(b.step())


def test_pm_recovered_is_one_short_lived_alert_after_pm_high_ends():
    b, mqtt, clock = make()
    for _ in range(9):
        node1(b, pm25=60)
        b.step()
        clock.t += 60
    clock.t += 60
    node1(b, pm25=60)
    assert "pm_high" in alerts(b.step())
    node1(b, pm25=30)
    state = b.step()
    assert "pm_high" not in alerts(state) and "pm_recovered" in alerts(state)
    rec = [a for a in state["alerts"] if a["type"] == "pm_recovered"][0]
    assert rec["level"] == "info" and rec["title"] == "ฝุ่นลดแล้ว"
    clock.t += 61
    node1(b, pm25=30)
    assert "pm_recovered" not in alerts(b.step())


def test_no_pm_recovered_when_pm_high_never_started():
    b, mqtt, clock = make()
    node1(b, pm25=20)
    assert "pm_recovered" not in alerts(b.step())


def test_pm_alert_follows_the_dashboard_setting():
    b, mqtt, clock = make()
    b.on_config(TOPIC_GW_CONFIG, {"pm_alert": 80})
    node1(b, pm25=60)
    b.step()
    clock.t += 700
    node1(b, pm25=60)
    assert "pm_high" not in alerts(b.step())


def test_charger_and_filter_alerts():
    b, mqtt, clock = make()
    node1(b)
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": True, "mode": "FAULT", "fault": "timer", "est_percent": 20})
    b.on_health(TOPIC_GW_HEALTH, {"fan_rpm_ratio": 0.5})
    assert sorted(alerts(b.step())) == ["battery_low", "charge_fault"]
    clock.t += 601
    node1(b)
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": True, "mode": "FAULT", "fault": "over_temp", "est_percent": 30})
    b.on_health(TOPIC_GW_HEALTH, {"fan_rpm_ratio": 0.5})
    assert sorted(alerts(b.step())) == ["charge_cut_temp", "filter_clogged"]
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"docked": True, "mode": "FULL", "est_percent": 100})
    assert "charge_full" in alerts(b.step())


# --- closed loop with the simulators -----------------------------------------------------------------------

def test_closed_loop_dust_raises_the_fan_and_cleans_the_room():
    """AIR-13 done-when: dust goes up and the fan speeds up by itself."""
    from tools.sim_node1 import Node1Model
    node = Node1Model(random.Random(3))
    b, mqtt, clock = make()
    fans = []
    for second in range(1800):
        if second == 60:
            node.start_dust("cooking")
        node.step(1.0)
        b.on_node1(TOPIC_NODE1_TELEMETRY, node.telemetry())
        b.step()
        for c in mqtt.published[-3:]:
            if c[0] == TOPIC_NODE1_CMD and c[1]["cmd"] == "fan":
                node.apply_cmd(c[1])
        fans.append(node.fan_pct)
        clock.t += 1
    assert fans[30] <= 45 and max(fans) >= 70 and fans[-1] <= 45  # clean room: low fan; dust: up; then back down


def test_closed_loop_charging_stops_when_nobody_is_there():
    """AIR-15 done-when: nobody seen for 15 min and the box stops charging by itself."""
    from tools.sim_node2 import Node2Model
    box = Node2Model(soc=0.4, rng=random.Random(1))
    box.fixed_batt_temp = 30.0
    b, mqtt, clock = make()
    charging = []
    sent = 0
    for second in range(1300):
        node1(b, batt_temp_c=30.0)
        if second < 60:
            person(b)
        else:
            nobody(b)
        b.on_node2(TOPIC_NODE2_TELEMETRY, dict(box.telemetry(), docked=box.plugged))
        b.step()
        for msg in mqtt.on(TOPIC_NODE2_CMD)[sent:]:
            box.apply_cmd(msg)
        sent = len(mqtt.on(TOPIC_NODE2_CMD))
        box.set_batt_temp(30.0)
        box.step(1.0)
        charging.append(box.mode == "CHARGING")
        clock.t += 1
    assert any(charging[:900]) and charging[900] is True
    assert not any(charging[965:])  # 15 min after the person left (+ one refresh), charging is off
    assert b.charge_reason.startswith("nobody seen")


def test_dashboard_buttons():
    from common.protocol import TOPIC_GW_UI_CMD
    b, mqtt, _ = make()
    node1(b, pan_deg=20.0)
    person(b, pan_err=-35.0, tilt_err=3.0)
    b.on_ui_cmd(TOPIC_GW_UI_CMD, {"cmd": "aim_person"})
    assert cmds(mqtt, "aim")[-1]["pan_deg"] == -15.0              # straight there, no 10 deg step limit
    b.on_ui_cmd(TOPIC_GW_UI_CMD, {"cmd": "survey_now"})
    assert mqtt.on("ab/gw/vision/cmd") == [{"cmd": "survey", "reason": "app"}]
    b.on_ui_cmd(TOPIC_GW_UI_CMD, {"cmd": "reset_fault"})
    assert mqtt.on(TOPIC_NODE2_CMD)[-1]["reset_fault"] is True
    nobody(b)
    b.on_ui_cmd(TOPIC_GW_UI_CMD, {"cmd": "aim_person"})
    assert len(cmds(mqtt, "aim")) == 1


def test_llm_fan_advice_drives_the_fan_while_fresh():
    from common.protocol import TOPIC_GW_AI_FAN
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=10)                                   # table: 25 %
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 35, "reason": "person in room"})
    state = b.step()
    assert state["fan_pct"] == 35 and state["fan_source"] == "llm" and cmds(mqtt, "fan")[-1]["pct"] == 35

    clock.t += 91                                       # advice went stale -> back to the table
    node1(b, pm25=10)
    state = b.step()
    assert state["fan_pct"] == 25 and state["fan_source"] == "rules"


def test_llm_cannot_starve_a_dusty_room_and_night_cap_wins():
    from common.protocol import TOPIC_GW_AI_FAN
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=80)                                   # table: 100 %
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 20, "reason": "quiet please"})
    assert b.step()["fan_pct"] == 80                    # at most 20 points under the table

    clock.minute = 23 * 60                              # night: cap 35 % still applies
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 90, "reason": "dusty"})
    node1(b, pm25=80)
    assert b.step()["fan_pct"] == 35


def test_llm_advice_works_without_pm_and_manual_mode_wins():
    from common.protocol import TOPIC_GW_AI_FAN
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=None)                                 # PMS5003 not reporting
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 45, "reason": "PM unknown"})
    assert b.step()["fan_pct"] == 45

    b.on_config(TOPIC_GW_CONFIG, {"fan_mode": "manual", "manual_fan_pct": 70})
    state = b.step()
    assert state["fan_pct"] == 70 and state["fan_source"] == "manual"


def test_fan_goes_quiet_while_listening_after_the_wake_word():
    from common.protocol import TOPIC_NODE1_EVENT
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=80)                                   # table: 100 %
    assert b.step()["fan_pct"] == 100
    b.on_event(TOPIC_NODE1_EVENT, {"type": "wake"})
    clock.t += 1
    node1(b, pm25=80)
    assert b.step()["fan_pct"] == 15 and cmds(mqtt, "fan")[-1]["pct"] == 15
    clock.t += 15                                       # listening over: back to normal at once
    node1(b, pm25=80)
    assert b.step()["fan_pct"] == 100 and cmds(mqtt, "fan")[-1]["pct"] == 100


def test_aim_pan_sign_flips_the_turn_direction():
    b, mqtt, clock = make({"aim_pan_sign": -1})
    node1(b, pan_deg=0.0)
    person(b, pan_err=10.0)                             # person to the right in the image
    b.step()
    assert cmds(mqtt, "aim")[-1]["pan_deg"] < 0          # flipped: head turns the other way


def test_spoken_fan_command_wins_for_voice_hold_s_then_ai_again():
    from common.protocol import TOPIC_GW_AI_FAN, TOPIC_GW_VOICE, TOPIC_NODE1_EVENT
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=10)
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 35, "reason": "moderate"})
    assert b.step()["fan_pct"] == 35
    b.on_event(TOPIC_NODE1_EVENT, {"type": "wake"})
    clock.t += 1
    node1(b, pm25=10)
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 35, "reason": "moderate"})
    state = b.step()
    assert state["fan_pct"] == 15 and state["fan_base_pct"] == 35      # listening dip; voice steps from 35
    b.on_voice(TOPIC_GW_VOICE, {"intent": "fan_max", "fan_pct": 100})
    clock.t += 1
    node1(b, pm25=10)
    state = b.step()
    assert state["fan_pct"] == 100 and state["fan_source"] == "voice"
    clock.minute = 23 * 60                              # night cap does not undo what the person asked
    clock.t += 60
    node1(b, pm25=10)
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 35, "reason": "moderate"})
    assert b.step()["fan_pct"] == 100
    clock.minute = 12 * 60
    clock.t += 600                                      # hold over: the AI decides again
    node1(b, pm25=10)
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 35, "reason": "moderate"})
    assert b.step()["fan_source"] == "llm"


def test_fan_steps_down_only_below_the_band_edge_minus_hysteresis():
    b, mqtt, clock = make()
    for pm in (36, 34, 36, 34, 33.5, 32):          # noise around the 35 edge of the 45 % / 70 % bands
        node1(b, pm25=pm)
        b.step()
        clock.t += 1
    assert [c["pct"] for c in cmds(mqtt, "fan")] == [70]       # 32 is low enough, but 70 % ran only 5 s
    clock.t += 60
    for pm in (32, 36):
        node1(b, pm25=pm)
        b.step()
        clock.t += 1
    assert [c["pct"] for c in cmds(mqtt, "fan")] == [70, 45, 70]  # down after the hold, up again at once


def test_node1_reboot_raises_an_alert_until_pan_zero():
    from common.protocol import TOPIC_GW_UI_CMD
    b, mqtt, clock = make()
    node1(b, up_s=500)
    assert "node1_rebooted" not in [a["type"] for a in b.step()["alerts"]]
    clock.t += 1
    node1(b, up_s=3, reset="brownout")                 # up_s went back: Node 1 restarted
    alerts = b.step()["alerts"]
    assert [a for a in alerts if a["type"] == "node1_rebooted"][0]["text"].count("brownout") == 1
    b.on_ui_cmd(TOPIC_GW_UI_CMD, {"cmd": "pan_zero"})
    assert cmds(mqtt, "pan_zero")[-1]["pan_deg"] == 0.0
    clock.t += 1
    node1(b, up_s=5)
    assert "node1_rebooted" not in [a["type"] for a in b.step()["alerts"]]


def test_node1_reboot_alert_ends_by_itself():
    b, mqtt, clock = make()
    node1(b, up_s=10)                                  # first telemetry is from a fresh boot
    assert "node1_rebooted" in [a["type"] for a in b.step()["alerts"]]
    clock.t += 601
    node1(b, up_s=611)
    assert "node1_rebooted" not in [a["type"] for a in b.step()["alerts"]]


def test_follow_person_off_keeps_the_head_still_but_the_button_still_aims():
    from common.protocol import TOPIC_GW_UI_CMD
    b, mqtt, clock = make({"follow_person": False})
    node1(b, pan_deg=0.0)
    person(b, pan_err=20.0)
    assert b.step()["mode"] == "aim_person" and cmds(mqtt, "aim") == []
    b.on_ui_cmd(TOPIC_GW_UI_CMD, {"cmd": "aim_person"})
    assert len(cmds(mqtt, "aim")) == 1


def test_remote_power_off_stops_commands_and_power_on_resends_the_fan():
    from common.protocol import TOPIC_NODE1_EVENT
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=80)
    assert b.step()["fan_pct"] == 100
    sent, aims = len(cmds(mqtt, "fan")), len(cmds(mqtt, "aim"))
    clock.t += 1
    node1(b, pm25=80, power=False)                     # "*" on the remote
    person(b, pan_err=30.0)
    state = b.step()
    assert state["mode"] == "off" and state["fan_pct"] == 0 and len(cmds(mqtt, "fan")) == sent
    assert len(cmds(mqtt, "aim")) == aims
    b.on_event(TOPIC_NODE1_EVENT, {"type": "power_on"})
    clock.t += 1
    node1(b, pm25=80, power=True)
    assert b.step()["fan_pct"] == 100 and len(cmds(mqtt, "fan")) == sent + 1   # sent again at once


def test_idle_center_off_never_sends_the_head_to_zero():
    b, mqtt, clock = make({"idle_center": False})
    node1(b, pan_deg=40.0)
    assert b.step()["mode"] == "idle" and cmds(mqtt, "aim") == []
    clock.t += 700
    node1(b, pan_deg=40.0)
    b.step()
    assert cmds(mqtt, "aim") == []


def test_pm_unplugged_clears_the_corrected_value():
    b, mqtt, clock = make()
    node1(b, pm25=50)
    assert b.step()["pm25_corrected"] is not None
    node1(b, pm25=None)                              # PMS5003 unplugged: Node 1 sends pm25 null
    assert b.step()["pm25_corrected"] is None


def test_llm_cannot_run_far_above_the_table():
    from common.protocol import TOPIC_GW_AI_FAN
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=30)                                   # table: 45 %
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 70, "reason": "keep current speed"})
    state = b.step()
    assert state["fan_pct"] == 60 and state["fan_rule_pct"] == 45   # at most 15 points over the table


def swing_cmds(mqtt):
    return [c["tilt_deg"] for c in cmds(mqtt, "aim") if "pan_deg" not in c]


def test_louver_swings_while_the_fan_blows_and_reverses_at_the_limit():
    b, mqtt, clock = make({"fan_table": TABLE, "louver_swing": True, "idle_center": False,
                           "swing_step_deg": 10, "swing_period_s": 2, "swing_limit_deg": 20})
    for _ in range(6):
        node1(b, pm25=50)                                # table: 100 %
        b.step()
        clock.t += 2
    assert swing_cmds(mqtt) == [10, 20, 10, 0, -10, -20]


def test_louver_does_not_swing_when_quiet_or_off():
    b, mqtt, clock = make({"fan_table": TABLE, "louver_swing": True, "idle_center": False})
    for _ in range(4):
        node1(b, pm25=5)                                 # table: 25 %, under swing_min_fan_pct
        b.step()
        clock.t += 2
    node1(b, pm25=50, power=False)                       # switched off with the remote
    b.step()
    assert swing_cmds(mqtt) == []


def test_llm_picks_the_louver_mode():
    from common.protocol import TOPIC_GW_AI_FAN
    b, mqtt, clock = make({"fan_table": TABLE, "louver_swing": True, "idle_center": False,
                           "swing_step_deg": 40, "swing_period_s": 5, "swing_limit_deg": 20})
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 50, "louver": "up", "reason": "person here"})
    node1(b, pm25=20)
    state = b.step()
    assert state["louver"] == "up" and swing_cmds(mqtt) == [20]
    clock.t += 6
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 50, "louver": "up", "reason": "same"})
    node1(b, pm25=20, tilt_deg=20)
    b.step()
    assert swing_cmds(mqtt) == [20]                      # already up: not sent again
    clock.t += 6
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 50, "louver": "stop", "reason": "quiet"})
    node1(b, pm25=20, tilt_deg=20)
    assert b.step()["louver"] == "stop" and swing_cmds(mqtt) == [20]
    clock.t += 100                                       # advice stale -> config default: swing
    node1(b, pm25=50, tilt_deg=20)
    assert b.step()["louver"] == "swing" and swing_cmds(mqtt) == [20, -20]


def test_louver_holds_still_after_a_wake_word():
    b, mqtt, clock = make({"fan_table": TABLE, "louver_swing": True, "idle_center": False,
                           "swing_step_deg": 40, "swing_period_s": 5, "swing_limit_deg": 20})
    b.on_event("ab/node1/event", {"type": "wake"})
    for _ in range(3):                                   # 10 s after the wake: still
        node1(b, pm25=50)
        b.step()
        clock.t += 5
    assert swing_cmds(mqtt) == []
    clock.t += 10
    node1(b, pm25=50)
    b.step()
    assert len(swing_cmds(mqtt)) == 1                    # swings again once the clip is over


def test_spoken_louver_mode_beats_the_llm():
    from common.protocol import TOPIC_GW_AI_FAN, TOPIC_GW_VOICE
    b, mqtt, clock = make({"fan_table": TABLE, "louver_swing": True, "idle_center": False,
                           "swing_step_deg": 40, "swing_period_s": 5, "swing_limit_deg": 20})
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 50, "louver": "swing", "reason": "r"})
    b.on_voice(TOPIC_GW_VOICE, {"intent": "louver_stop", "louver": "stop"})
    node1(b, pm25=50)
    assert b.step()["louver"] == "stop" and swing_cmds(mqtt) == []


def test_llm_louver_off_ignores_gemini_swing():
    from common.protocol import TOPIC_GW_AI_FAN
    b, mqtt, clock = make({"fan_table": TABLE, "louver_swing": False, "llm_louver": False, "idle_center": False})
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 100, "louver": "swing", "reason": "r"})
    node1(b, pm25=50)
    assert b.step()["louver"] is None and swing_cmds(mqtt) == []


def test_a_spoken_swing_stops_by_itself_after_swing_max_s():
    from common.protocol import TOPIC_GW_VOICE
    b, mqtt, clock = make({"fan_table": TABLE, "louver_swing": False, "llm_louver": False, "idle_center": False,
                           "swing_max_s": 300, "swing_step_deg": 40, "swing_period_s": 5, "swing_limit_deg": 20})
    b.on_voice(TOPIC_GW_VOICE, {"intent": "louver_swing", "louver": "swing"})
    node1(b, pm25=50)
    assert b.step()["louver"] == "swing" and len(swing_cmds(mqtt)) == 1
    clock.t += 301
    node1(b, pm25=50)
    assert b.step()["louver"] == "stop"
    n = len(swing_cmds(mqtt))
    clock.t += 10
    node1(b, pm25=50)
    b.step()
    assert len(swing_cmds(mqtt)) == n                    # stays still
    b.on_voice(TOPIC_GW_VOICE, {"intent": "louver_swing", "louver": "swing"})   # asked again: 5 more min
    node1(b, pm25=50)
    assert b.step()["louver"] == "swing"


def test_charge_fault_alert_text_is_thai():
    from brain.decision import FAULT_TH
    assert FAULT_TH["ina_lost"] == "วัดกระแสไม่ได้ (INA226 หลุด)"
    assert set(FAULT_TH) == {"over_current", "over_temp", "timer", "ina_lost"}


def test_spoken_auto_drops_the_held_fan_at_once():
    from common.protocol import TOPIC_GW_AI_FAN, TOPIC_GW_VOICE
    b, mqtt, clock = make({"fan_table": TABLE})
    node1(b, pm25=10)
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 35, "reason": "moderate"})
    b.on_voice(TOPIC_GW_VOICE, {"intent": "fan_max", "fan_pct": 100})
    assert b.step()["fan_source"] == "voice"
    b.on_voice(TOPIC_GW_VOICE, {"intent": "auto", "fan_auto": True})
    clock.t += 1
    node1(b, pm25=10)
    b.on_ai_fan(TOPIC_GW_AI_FAN, {"fan_pct": 35, "reason": "moderate"})
    state = b.step()
    assert state["fan_pct"] == 35 and state["fan_source"] != "voice"


def test_remote_zero_key_is_pan_zero():
    from common.protocol import TOPIC_NODE1_EVENT
    b, mqtt, clock = make()
    b.on_event(TOPIC_NODE1_EVENT, {"type": "ir", "key": 0x19})
    assert cmds(mqtt, "pan_zero")[-1]["pan_deg"] == 0.0
    b.on_event(TOPIC_NODE1_EVENT, {"type": "ir", "key": 0x47})   # other keys: logged only
    assert len(cmds(mqtt, "pan_zero")) == 1


def test_remote_1_and_2_switch_node2_field_test():
    from common.protocol import TOPIC_NODE1_EVENT, TOPIC_NODE2_CMD, TOPIC_NODE2_TELEMETRY
    b, mqtt, clock = make()
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"mode": "IDLE", "ina_ok": True})
    b.on_event(TOPIC_NODE1_EVENT, {"type": "ir", "key": 0x45})
    assert mqtt.on(TOPIC_NODE2_CMD)[-1]["field_test"] is True
    b.on_event(TOPIC_NODE1_EVENT, {"type": "ir", "key": 0x46})
    sent = mqtt.on(TOPIC_NODE2_CMD)[-1]
    assert sent["field_test"] is False and "seq" in sent


def test_remote_2_keeps_field_test_while_ina226_is_lost():
    from common.protocol import TOPIC_NODE1_EVENT, TOPIC_NODE2_CMD, TOPIC_NODE2_TELEMETRY
    b, mqtt, clock = make()
    b.on_node2(TOPIC_NODE2_TELEMETRY, {"mode": "FIELD_TEST", "ina_ok": False})
    b.on_event(TOPIC_NODE1_EVENT, {"type": "ir", "key": 0x46})
    assert not [m for m in mqtt.on(TOPIC_NODE2_CMD) if "field_test" in m]
