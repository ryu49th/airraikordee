import random

from brain.decision import Brain
from conftest import FakeMqtt
from tools.metrics_recorder import Recorder
from tools.metrics_report import build, by_topic, load, markdown, parse_window, pct, write_csv


class Clock(object):
    def __init__(self):
        self.t = 1794384000.0

    def __call__(self):
        return self.t


def simulate(path, seconds=1500, drop_every=50, person_until=60):
    """A small field test: sim_node1 + sim_node2 + decision.py, every message recorded like on the Jetson."""
    from tools.sim_node1 import Node1Model
    from tools.sim_node2 import Node2Model
    clock = Clock()
    rec = Recorder(path, clock=clock)
    node1, box = Node1Model(random.Random(3)), Node2Model(soc=0.4, rng=random.Random(1))
    mqtt = FakeMqtt()
    brain = Brain({}, mqtt, clock=clock, local_minutes=lambda t: 12 * 60)
    seq1 = seq2 = 0
    sent = 0
    for s in range(seconds):
        if s == 60:
            node1.start_dust("cooking")
        node1.step(1.0)
        seq1 += 1
        tel = dict(node1.telemetry(), node_id="node1", seq=seq1, ts=clock.t)
        if s % drop_every != 7:            # lose one telemetry message in every 50
            rec.on_message("ab/node1/telemetry", tel)
            brain.on_node1("ab/node1/telemetry", tel)
        person = s < person_until
        vis = {"persons": [{"pan_err_deg": 0.5, "tilt_err_deg": 0}] if person else [], "person_present": person}
        brain.on_vision("ab/gw/vision", vis)
        rec.on_message("ab/gw/vision", vis)
        if s % 2 == 0:
            seq2 += 1
            t2 = dict(box.telemetry(), node_id="node2", seq=seq2, ts=clock.t, docked=box.plugged)
            rec.on_message("ab/node2/telemetry", t2)
            brain.on_node2("ab/node2/telemetry", t2)
        state = brain.step()
        for topic, msg in mqtt.published[sent:]:
            rec.on_message(topic, msg)
            if topic == "ab/node1/cmd":
                node1.apply_cmd(msg)
                clock.t += 0.03
                rec.on_message("ab/node1/ack", {"ack_seq": msg["seq"]})
            elif topic == "ab/node2/cmd":
                box.apply_cmd(msg)
                clock.t += 0.2
                rec.on_message("ab/node2/ack", {"ack_seq": msg["seq"]})
        sent = len(mqtt.published)
        box.set_batt_temp(30.0)
        box.step(1.0)
        clock.t = 1794384000.0 + s + 1
        assert state["mode"] in ("aim_person", "idle")
    rec.on_message("ab/gw/voice", {"intent": "fan_up", "source": "keywords", "ok": True, "latency_s": 2.4})
    rec.on_message("ab/gw/voice", {"intent": "unknown", "source": "llm", "ok": False, "latency_s": 3.9})
    rec.on_message("ab/node1/audio", {"audio": 1, "i": 0, "pcm": "AAAA"})
    rec.flush()


def section(result, title):
    return dict((a, (b, c)) for t, lines in result if t.startswith(title) for a, b, c in lines)


def test_report_from_a_simulated_test(tmp_path):
    db = str(tmp_path / "metrics.db")
    simulate(db)
    rows = load(db)
    assert not by_topic(rows, "ab/node1/audio")                       # audio frames are not stored
    assert len(by_topic(rows, "ab/gw/vision")) <= 1500 + 2              # vision throttled to 1 Hz
    result, start, end = build(rows)

    link = section(result, "1.")
    delivery = float(link["node1 packet delivery"][0].rstrip(" %"))
    assert 97.5 <= delivery <= 98.5                                     # 1 in 50 dropped
    assert link["node2 packet delivery"][0] == "100.0 %"
    assert link["node1 median telemetry interval"][0] == "1.0 s"

    cmds = section(result, "2.")
    assert cmds["node1 ACK rate"][0] == "100.0 %" and "0.03 s" in cmds["node1 command -> ACK latency"][0]

    loop = section(result, "3.")
    assert loop["PM rises into a higher fan band"][0] >= 2 and loop["band rises with no fan command within 120 s"][0] == 0
    assert "n=" in loop["fan command -> Node 1 reports new fan %"][0]

    charge = section(result, "4.")
    assert charge["charging while not allowed"][0] == 0                  # the box stopped when nobody was there
    assert "CHARGING" in charge["time per Node 2 mode"][0] and "nobody seen" in charge["refusal reasons"][0]

    voice = section(result, "7.")
    assert voice["voice commands"][0] == 2 and voice["understood"][0] == "50.0 %"

    md = markdown(result, start, end, len(rows))
    assert md.startswith("# AirRaiKorDee metrics") and "| node1 packet delivery |" in md
    write_csv(result, str(tmp_path / "csv"))
    assert (tmp_path / "csv" / "1_data_link.csv").exists()


def test_unsafe_charging_is_counted(tmp_path):
    db = str(tmp_path / "m.db")
    clock = Clock()
    rec = Recorder(db, clock=clock)
    rec.on_message("ab/node2/cmd", {"seq": 1, "charge_allowed": False, "reason": "nobody seen for 15 min"})
    for _ in range(5):
        clock.t += 100
        rec.on_message("ab/node2/telemetry", {"seq": 1, "mode": "CHARGING", "charging": True})
    rec.flush()
    result, _, _ = build(load(db))
    assert section(result, "4.")["charging while not allowed"][0] == 5


def test_helpers():
    assert pct([1, 2, 3, 4], 50) == 2.5 and pct([], 50) is None
    assert parse_window("24h") == 86400 and parse_window("30m") == 1800
