"""The brain (AIR-13 fan curve, AIR-14 modes, AIR-15 charge permission and alerts; spec section 4 decision.py).

Once a second it looks at the latest messages and decides:

PM and fan (AIR-13)
  pm25_corrected = pm25 / (1 + k * max(0, rh - 60) / 40)   (rh from ab/gw/env; without it, no correction)
  fan % from `fan_table` on pm25_corrected, at most `night_fan_max` at night.
  AI loop: while ai/llm_fan.py's advice (ab/gw/ai/fan) is younger than `llm_fan_valid_s`, its fan % is used instead
  (also when PM is unknown), but never more than `llm_fan_max_below` points under the table, and the night cap
  still applies. Old or missing advice -> the table again. ab/gw/state says which one drove the fan (fan_source). Sent as ab/node1/cmd fan when the
  value changes and again every `fan_resend_s`. With fan_mode "manual" on the dashboard, config_listener sends the
  fan and this module only reports it. Nothing is sent while the stop button is held.

Mode (AIR-14), first match wins
  night       enabled and inside night_start..night_end: fan capped, the head keeps its last aim
  survey      vision.py is turning the head through its 8 photos (it starts surveys itself: every 30 min and
              on a dust spike from cause_rules); this module does not aim meanwhile
  aim_person  a person was seen within idle_after_s (10 min): P-control on the nearest person's pan/tilt error
              (deadband 3 deg, at most 10 deg per update); after the person leaves the head stays where it was
  idle        nobody for 10 min: the head turns back to the room centre (pan 0, tilt 0) once

Charging (AIR-15, safety rule 4.3: never charge lithium unattended)
  charge_allowed = docked AND a person seen (or "I am here" pressed) within 15 min AND battery temperature known
  and < 45 C. Sent on ab/node2/cmd when it changes and every `charge_refresh_s` (30 s; the box stops by itself
  60 s after the last refresh, so a lost Jetson or Wi-Fi stops charging too).

Alerts (in ab/gw/state.alerts while active; the uploader stores each new one and notify/discord.py sends it)
  pm_high          pm25_corrected > pm_alert for pm_alert_min minutes (ends below 90 % of pm_alert)
  charge_cut_temp  docked and charging refused for temperature, or Node 2 latched an over-temperature FAULT
  charge_fault     Node 2 in FAULT for any other reason
  battery_low      est_percent < 25
  charge_full      Node 2 in FULL
  filter_clogged   health.py's fan_rpm_ratio below `clogged_ratio` for 10 min
  stop_pressed     the stop button is held
  node1_rebooted   Node 1 restarted (telemetry up_s went back): its head position starts again at 0 wherever the
                   head is; ends after node1_reboot_show_s or a pan_zero command (ab/gw/ui_cmd {"cmd": "pan_zero"})
  (node_offline comes from health.py and uart_fail from uart_bridge, as one-off ab/gw/alert messages.)

Publishes ab/gw/state {ts, mode, fan_pct, target {pan_deg, tilt_deg}, pm25_corrected, alerts: [...]} every second.

Run on the Jetson from gateway/:  python3 -m brain.decision
"""
import logging
import threading
import time

from common.protocol import (TOPIC_GW_AI_FAN, TOPIC_GW_VOICE, TOPIC_GW_CONFIG, TOPIC_GW_ENV, TOPIC_GW_HEALTH, TOPIC_GW_STATE, TOPIC_GW_UI_CMD,
                             TOPIC_GW_VISION, TOPIC_NODE1_CMD, TOPIC_NODE1_EVENT, TOPIC_NODE1_TELEMETRY,
                             TOPIC_NODE2_CMD, TOPIC_NODE2_TELEMETRY, SeqCounter, now_ts)

# NEC command byte of the remote's "0" key (Node 1 reports keys other than "*" as event "ir"): pan_zero, i.e.
# "the head faces the front now". "*" is handled on Node 1 itself (power off / on).
IR_KEY_PAN_ZERO = 0x19
# Remote "1" / "2": Node 2 field test on / off (dock powers the unit with no battery; saved in Node 2's flash).
# "2" is refused while Node 2 reports ina_ok false: leaving field test would latch FAULT ina_lost and switch the
# dock's MOSFET off, which cuts a battery-less unit's power (7 Dec 2026).
IR_KEY_FIELD_ON = 0x45
IR_KEY_FIELD_OFF = 0x46

log = logging.getLogger("decision")

TOPIC_VISION_CMD = "ab/gw/vision/cmd"
# Node 2 fault codes -> words for the LINE / app alert ("กล่องชาร์จหยุดเพราะ...")
FAULT_TH = {"over_current": "กระแสเกิน", "over_temp": "ร้อนเกิน", "timer": "ชาร์จนานเกินเวลา",
            "ina_lost": "วัดกระแสไม่ได้ (INA226 หลุด)"}
TOPIC_CAUSE_REQUEST = "ab/gw/cause/request"

DEFAULTS = {
    "pm_alert": 35,
    "pm_alert_min": 10,
    "pm_recovered_show_s": 60,
    "node1_reboot_show_s": 600,  # how long the "Node 1 restarted" alert stays (unless pan_zero is sent)
    "humidity_k": 0.5,
    "fan_table": [[15, 25], [35, 45], [55, 70], [100000, 100]],
    "fan_hysteresis_ugm3": 3,    # step the fan down only this far below a band edge
    "fan_min_hold_s": 60,        # and only after this long at the current speed
    "night_enabled": True,
    "night_start": "22:00",
    "night_end": "06:00",
    "night_fan_max": 35,
    "idle_after_s": 600,
    "aim_deadband_deg": 3,
    "aim_max_step_deg": 10,
    "aim_gain": 0.8,
    "aim_pan_sign": 1,
    "louver_swing": False,       # true: while the fan runs, the louver sweeps up and down (tilt only, pan stays)
    "llm_louver": True,          # false: Gemini's louver choice is ignored (only voice moves the louver)
    "swing_max_s": 0,            # > 0: a swing stops by itself after this long (until swing is asked for again)
    "swing_step_deg": 5,         # tilt change per step
    "swing_period_s": 2.0,       # one step this often
    "swing_limit_deg": 20,       # sweep between -limit and +limit (Node 1 allows +-20)
    "swing_min_fan_pct": 45,     # no swing below this fan speed (quiet / low air)
    "swing_pause_s": 60,         # after aiming at a person the louver stays put this long
    "idle_center": True,         # false: idle mode never turns the head back to pan 0 by itself
    "follow_person": True,       # false: aim_person mode does not turn the head (the "aim_person" button and
                                 # "หันมาทางนี้" still turn it once)           # -1 if the head turns AWAY from people (camera/stepper direction flipped)
    "charge_person_window_s": 900,
    "charge_max_temp_c": 45,
    "charge_refresh_s": 30,
    "fan_resend_s": 60,
    "stale_s": 30,               # sensor data older than this is ignored
    "vision_stale_s": 3,
    "clogged_ratio": 0.7,
    "clogged_for_s": 600,
    "battery_low_pct": 25,
    "llm_fan": True,             # use ai/llm_fan.py's advice while it is fresh
    "llm_fan_valid_s": 90,       # advice older than this is ignored (Gemini down, Wi-Fi lost) -> fan_table
    "llm_fan_max_below": 20,     # the LLM may go at most this many points under the fan_table value
    "llm_fan_max_above": 15,     # ...and at most this many over it (keeps Auto close to the owner's table)
    "listen_quiet_s": 15,        # after the wake word: fan at most listen_fan_max so the mic hears the speaker
    "listen_fan_max": 15,
    "voice_hold_s": 600,         # a spoken fan command ("full speed") is kept this long, then the AI/table again
}
PAN_LIMIT = 60.0                 # head range -60..+60 (firmware allows ±100; ±100 pulled the cable off, 6 Dec 2026)
TILT_LIMIT = 30.0

TITLES = {
    "pm_high": "PM2.5 สูง", "charge_cut_temp": "หยุดชาร์จเพราะร้อนเกิน", "charge_fault": "ที่ชาร์จขัดข้อง",
    "battery_low": "แบตเตอรี่ต่ำ", "charge_full": "ชาร์จเต็มแล้ว", "filter_clogged": "ไส้กรองอุดตัน",
    "stop_pressed": "กดปุ่มหยุด", "pm_recovered": "ฝุ่นลดแล้ว", "node1_rebooted": "Node 1 รีสตาร์ท",
}
LEVELS = {"pm_high": "warn", "charge_cut_temp": "crit", "charge_fault": "crit", "battery_low": "warn",
          "charge_full": "info", "filter_clogged": "warn", "stop_pressed": "info", "pm_recovered": "info",
          "node1_rebooted": "warn"}


def correct_pm(pm25, rh, k):
    if rh is None or rh <= 60:
        return float(pm25)
    return float(pm25) / (1.0 + k * (rh - 60.0) / 40.0)


def fan_from_table(pm, table):
    for upper, pct in table:
        if pm <= upper:
            return int(pct)
    return int(table[-1][1])


def minutes_of_day(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def in_window(now_min, start, end):
    """True if now_min is inside start..end (minutes of the day); the window may cross midnight."""
    if start == end:
        return False
    if start < end:
        return start <= now_min < end
    return now_min >= start or now_min < end


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


class Brain(object):
    def __init__(self, cfg, mqtt, clock=time.time, local_minutes=None):
        c = dict(DEFAULTS)
        c.update(cfg.get("decision") or {})
        self.c = c
        self.mqtt = mqtt
        self.clock = clock
        self.local_minutes = local_minutes or (lambda t: time.localtime(t).tm_hour * 60 + time.localtime(t).tm_min)
        self._lock = threading.Lock()
        self._seq1 = SeqCounter()
        self._seq2 = SeqCounter()
        self._stop = threading.Event()
        self._thread = None
        # latest inputs: (time received, message)
        self.node1 = None
        self.node2 = None
        self.env = None
        self.vision = None
        self.health = None
        self.ai_fan = None               # (time received, ab/gw/ai/fan message)
        self.settings = {}
        self.person_seen_at = None       # camera
        self.present_confirmed_at = None  # "I am here" from the dashboard / voice
        # decisions
        self.mode = "idle"
        self.fan_pct = None
        self.fan_source = None           # "llm", "rules" or "manual"
        self.fan_reason = None
        self._listen_until = 0.0
        self.voice_fan = None            # (time, pct) from ab/gw/voice
        self.voice_louver = None         # (time, mode) from ab/gw/voice
        self.fan_base_pct = None         # fan % before the listening dip (voice steps from this)         # fan kept quiet until then (wake word: the mic is next to the fan)
        self.target = {"pan_deg": 0.0, "tilt_deg": 0.0}
        self.pm25_corrected = None
        self.fan_rule_pct = None         # fan_table % for the current PM (sent to the LLM as its anchor)
        self.charge_allowed = None
        self.charge_reason = None
        self.charge_block = None         # why charging is refused: docked / nobody / temp_unknown / hot
        self._fan_sent = (None, 0.0)
        self._band_pct = None           # fan % of the PM band in use (for the step-down hysteresis)
        self._band_since = 0.0
        self._charge_sent_at = 0.0
        self._idle_centred = False
        self._pm_high_since = None
        self._recovered_until = 0
        self._node1_up = None           # last telemetry up_s
        self._node1_boot = None         # (time seen, reset reason) of the last Node 1 reboot, until pan_zero
        self._charge_temp_clear_since = None
        self._clogged_since = None
        self.active = {}                 # alert type -> StateAlert
        self.stats = {"ticks": 0, "fan_cmds": 0, "aim_cmds": 0, "charge_cmds": 0, "swing_cmds": 0}
        self._swing_tilt = None          # louver angle last sent by the swing (None = start from Node 1's)
        self._swing_dir = 1
        self._swing_at = 0.0
        self._swing_pause_until = 0.0
        self._swing_key, self._swing_started = None, 0.0   # what asked for the swing, and since when
        self.louver = None               # louver mode in use: swing / up / down / stop (LLM advice, else config)
        self._louver_sent = (None, 0.0)  # (tilt, time) last sent for up/down

    # --- lifecycle ---

    def start(self):
        subs = ((TOPIC_NODE1_TELEMETRY, self.on_node1), (TOPIC_NODE1_EVENT, self.on_event),
                (TOPIC_NODE2_TELEMETRY, self.on_node2), (TOPIC_GW_ENV, self.on_env),
                (TOPIC_GW_VISION, self.on_vision), (TOPIC_GW_HEALTH, self.on_health),
                (TOPIC_GW_CONFIG, self.on_config), (TOPIC_GW_UI_CMD, self.on_ui_cmd),
                (TOPIC_GW_AI_FAN, self.on_ai_fan), (TOPIC_GW_VOICE, self.on_voice))
        for topic, handler in subs:
            self.mqtt.subscribe(topic, handler)
        self._thread = threading.Thread(target=self._loop, name="decision", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self._thread:
            self._thread.join(3.0)

    def _loop(self):
        while not self._stop.wait(1.0):
            try:
                self.step()
            except Exception:
                log.exception("decision step failed")

    # --- inputs ---

    def on_node1(self, topic, msg):
        now = self.clock()
        with self._lock:
            self.node1 = (now, msg)
            up = msg.get("up_s")
            if isinstance(up, (int, float)):
                # up_s went back, or the first telemetry we see is from a fresh boot
                if (self._node1_up is None and up < 120) or (self._node1_up is not None and up < self._node1_up - 5):
                    self._node1_boot = (now, msg.get("reset") or "unknown")
                    log.warning("Node 1 restarted (reset %s, up %ss): head position may be wrong",
                                self._node1_boot[1], up)
                self._node1_up = up

    def on_event(self, topic, msg):
        if msg.get("type") == "ir" and msg.get("key") == IR_KEY_PAN_ZERO:
            log.info("remote 0: pan_zero")       # the head faces the front now (turned by hand)
            self.on_ui_cmd(topic, {"cmd": "pan_zero", "pan_deg": 0.0, "source": "remote"})
            return
        if msg.get("type") == "ir" and msg.get("key") in (IR_KEY_FIELD_ON, IR_KEY_FIELD_OFF):
            self._remote_field_test(msg["key"] == IR_KEY_FIELD_ON)
            return
        if msg.get("type") == "wake":
            self._listen_until = self.clock() + float(self.c["listen_quiet_s"])
            # louver still while someone speaks: servo commands during a clip cost audio frames (6 Dec 14:40)
            self._swing_pause_until = max(self._swing_pause_until,
                                          self.clock() + max(15.0, float(self.c["listen_quiet_s"])))
        if msg.get("type") == "power_on":
            self._fan_sent = (None, 0.0)            # send the fan speed again at once (Node 1 dropped it while off)
            self._idle_centred = False
            log.info("switched on with the remote")
        elif msg.get("type") == "power_off":
            log.info("switched off with the remote")
        if msg.get("type") == "stop_pressed":
            log.info("stop button pressed")

    def _remote_field_test(self, on):
        with self._lock:
            node2 = self._fresh(self.node2, self.clock())
        if not on and node2 and node2.get("ina_ok") is False:
            log.warning("remote 2: field test stays ON - Node 2 cannot read its INA226 (ina_ok false); "
                        "leaving it would latch FAULT ina_lost and cut the dock's power")
            return
        self.mqtt.publish(TOPIC_NODE2_CMD, {"seq": self._seq2.next(), "ts": now_ts(), "field_test": on,
                                            "reason": "remote"})
        log.info("remote %s: Node 2 field test %s", "1" if on else "2", "on" if on else "off")

    def on_node2(self, topic, msg):
        with self._lock:
            self.node2 = (self.clock(), msg)

    def on_env(self, topic, msg):
        with self._lock:
            self.env = (self.clock(), msg)

    def on_vision(self, topic, msg):
        with self._lock:
            self.vision = (self.clock(), msg)
            if msg.get("person_present"):
                self.person_seen_at = self.clock()

    def on_health(self, topic, msg):
        with self._lock:
            self.health = (self.clock(), msg)

    def on_voice(self, topic, msg):
        if msg.get("fan_auto"):          # "ออโต้": drop the held spoken fan speed and louver mode now
            with self._lock:
                self.voice_fan = None
                self.voice_louver = None
            self._listen_until = 0.0
            log.info("voice: fan and louver back to automatic")
            return
        if msg.get("louver") in ("swing", "up", "down", "stop"):
            with self._lock:
                self.voice_louver = (self.clock(), msg["louver"])
            log.info("voice: louver %s for %d min", msg["louver"], int(self.c["voice_hold_s"]) // 60)
        pct = msg.get("fan_pct")
        if isinstance(pct, (int, float)) and not isinstance(pct, bool):
            with self._lock:
                self.voice_fan = (self.clock(), int(clamp(pct, 0, 100)))
            self._listen_until = 0.0     # the command is in: no need to stay quiet any longer
            log.info("voice: fan %d%% for %d min", pct, int(self.c["voice_hold_s"]) // 60)

    def on_ai_fan(self, topic, msg):
        if isinstance(msg.get("fan_pct"), (int, float)) and not isinstance(msg.get("fan_pct"), bool):
            with self._lock:
                self.ai_fan = (self.clock(), msg)

    def on_config(self, topic, msg):
        keep = ("pm_alert", "night_enabled", "night_start", "night_end", "fan_mode", "manual_fan_pct")
        with self._lock:
            self.settings = dict((k, msg[k]) for k in keep if k in msg)

    def on_ui_cmd(self, topic, msg):
        """Dashboard buttons (ab/gw/ui_cmd). reset_filter is health.py's and test_notify discord.py's."""
        cmd = msg.get("cmd")
        if cmd == "confirm_present":
            with self._lock:
                self.present_confirmed_at = self.clock()
            log.info("presence confirmed from the %s", msg.get("source", "app"))
        elif cmd == "reset_fault":
            self.mqtt.publish(TOPIC_NODE2_CMD, {"seq": self._seq2.next(), "ts": now_ts(), "reset_fault": True,
                                                "charge_allowed": bool(self.charge_allowed),
                                                "reason": self.charge_reason or "reset_fault"})
            log.info("reset_fault sent to Node 2")
        elif cmd == "aim_person":
            self.aim_now()
        elif cmd == "pan_zero":
            deg = msg.get("pan_deg", 0.0)
            deg = float(deg) if isinstance(deg, (int, float)) else 0.0
            self._cmd1({"cmd": "pan_zero", "pan_deg": deg})
            with self._lock:
                self._node1_boot = None
                self.target["pan_deg"] = deg
            log.info("pan_zero: Node 1 now counts the head at %.1f deg", deg)
        elif cmd == "survey_now":
            self.mqtt.publish(TOPIC_VISION_CMD, {"cmd": "survey", "reason": "app"})
            log.info("survey requested from the app")

    def aim_now(self):
        """Turn straight to the nearest person the camera sees (button on the dashboard). Returns the target."""
        now = self.clock()
        with self._lock:
            vision = self._fresh(self.vision, now, self.c["vision_stale_s"])
            node1 = self._fresh(self.node1, now)
        persons = (vision or {}).get("persons") or []
        if not persons or not node1:
            log.info("aim_person: nobody in view")
            return None
        p = persons[0]
        pan = clamp(float(node1.get("pan_deg") or 0.0) + float(self.c["aim_pan_sign"]) * float(p.get("pan_err_deg") or 0.0),
                    -PAN_LIMIT, PAN_LIMIT)
        tilt = clamp(float(node1.get("tilt_deg") or 0.0) + float(p.get("tilt_err_deg") or 0.0),
                     -TILT_LIMIT, TILT_LIMIT)
        self.target = {"pan_deg": round(pan, 1), "tilt_deg": round(tilt, 1)}
        self._cmd1({"cmd": "aim", "pan_deg": self.target["pan_deg"], "tilt_deg": self.target["tilt_deg"]})
        self.stats["aim_cmds"] += 1
        self._pause_swing(now)
        return self.target

    # --- helpers ---

    def _fresh(self, item, now, limit=None):
        if item is None or now - item[0] > (limit if limit is not None else self.c["stale_s"]):
            return None
        return item[1]

    def _setting(self, name):
        v = self.settings.get(name)
        return self.c[name] if v is None else v

    # --- one decision step ---

    def step(self):
        now = self.clock()
        with self._lock:
            node1 = self._fresh(self.node1, now)
            node2 = self._fresh(self.node2, now)
            env = self._fresh(self.env, now, 120)
            vision = self._fresh(self.vision, now, self.c["vision_stale_s"])
            health = self._fresh(self.health, now, 60)
            times = [t for t in (self.person_seen_at, self.present_confirmed_at) if t is not None]
            seen = max(times) if times else None
            camera_seen = self.person_seen_at
        self.stats["ticks"] += 1
        button = bool(node1 and node1.get("button"))

        # PM and humidity
        if node1 and isinstance(node1.get("pm25"), (int, float)):
            rh = env.get("rh") if env and isinstance(env.get("rh"), (int, float)) else None
            self.pm25_corrected = round(correct_pm(node1["pm25"], rh, float(self.c["humidity_k"])), 1)
        else:
            self.pm25_corrected = None   # Node 1 silent or PMS5003 unplugged (pm25 null): never keep a stale value

        # mode
        night = self._setting("night_enabled") is not False and in_window(
            self.local_minutes(now), minutes_of_day(self._setting("night_start")),
            minutes_of_day(self._setting("night_end")))
        surveying = bool(vision and vision.get("surveying"))
        recent_person = camera_seen is not None and now - camera_seen < self.c["idle_after_s"]
        powered_off = bool(node1) and node1.get("power") is False      # "*" on the IR remote switched it off
        mode = ("off" if powered_off else "night" if night else "survey" if surveying
                else "aim_person" if recent_person else "idle")
        if mode != self.mode:
            log.info("mode %s -> %s", self.mode, mode)
            self.mode = mode

        if powered_off:
            self.fan_pct, self.fan_source, self.fan_reason = 0, "off", "switched off with the remote"
        elif not button:
            self._decide_fan(now, night)
            self._decide_aim(now, mode, vision, node1)
            self._decide_swing(now, mode, node1)
        self._decide_charge(now, node1, node2, seen)
        self._update_alerts(now, node1, node2, health, button)

        state = {"ts": int(now), "mode": self.mode, "fan_pct": self.fan_pct, "fan_source": self.fan_source,
                 "fan_base_pct": self.fan_base_pct, "fan_rule_pct": self.fan_rule_pct, "louver": self.louver,
                 "fan_reason": self.fan_reason,
                 "target": {"pan_deg": round(self.target["pan_deg"], 1), "tilt_deg": round(self.target["tilt_deg"], 1)},
                 "pm25_corrected": self.pm25_corrected, "charge_allowed": bool(self.charge_allowed),
                 "charge_block": self.charge_block,
                 "alerts": sorted(self.active.values(), key=lambda a: a["since"])}
        self.mqtt.publish(TOPIC_GW_STATE, state, qos=0)
        return state

    def _cmd1(self, body):
        body = dict(body)
        body["seq"] = self._seq1.next()
        body["ts"] = now_ts()
        self.mqtt.publish(TOPIC_NODE1_CMD, body)

    def _table_pct(self, now):
        """fan_table % for pm25_corrected, with the step-down hysteresis.

        Step down only once PM is fan_hysteresis_ugm3 below the band edge: PM noise around an edge would
        otherwise flip the fan every second or two (seen in the metrics of a simulated run).
        The loop itself also oscillates (more fan -> PM falls under the edge -> less fan -> PM back up), so a
        step down also waits until the fan has run fan_min_hold_s at the current speed. Steps up are immediate.
        """
        pct = fan_from_table(self.pm25_corrected, self.c["fan_table"])
        prev = self._band_pct
        if prev is not None and pct < prev:
            pct = max(pct, fan_from_table(self.pm25_corrected + float(self.c["fan_hysteresis_ugm3"]),
                                          self.c["fan_table"]))
            if now - self._band_since < float(self.c["fan_min_hold_s"]):
                pct = prev
        if pct != prev:
            self._band_since = now
        self._band_pct = pct
        return pct

    def _decide_fan(self, now, night):
        if self.settings.get("fan_mode") == "manual" and self.settings.get("manual_fan_pct") is not None:
            self.fan_pct = int(self.settings["manual_fan_pct"])  # config_listener sends it
            self.fan_source, self.fan_reason = "manual", None
            self._fan_sent = (None, 0.0)
            return
        with self._lock:
            advice = self._fresh(self.ai_fan, now, self.c["llm_fan_valid_s"]) if self.c["llm_fan"] else None
            spoken = self.voice_fan if self.voice_fan and now - self.voice_fan[0] < self.c["voice_hold_s"] else None
        rule = None if self.pm25_corrected is None else self._table_pct(now)
        self.fan_rule_pct = rule
        if spoken is not None:
            pct, source, reason = spoken[1], "voice", "spoken command"     # the person asked: no night cap either
        elif advice is not None:
            pct = int(clamp(int(advice["fan_pct"]), 0, 100))
            if rule is not None:
                pct = max(pct, rule - int(self.c["llm_fan_max_below"]))  # cannot starve a dusty room
                pct = min(pct, rule + int(self.c["llm_fan_max_above"]))  # nor run far louder than the table
            source, reason = "llm", advice.get("reason")
        elif rule is not None:
            pct, source, reason = rule, "rules", None
        else:
            return  # no fresh PM and no LLM advice: leave the fan as it is
        if night and source != "voice":
            pct = min(pct, int(self.c["night_fan_max"]))
        self.fan_base_pct = pct
        if now < self._listen_until:
            pct = min(pct, int(self.c["listen_fan_max"]))   # listening: quiet fan, back to normal afterwards
        self.fan_pct = pct
        self.fan_source, self.fan_reason = source, reason
        last, at = self._fan_sent
        if pct != last or now - at >= self.c["fan_resend_s"]:
            if pct != last:
                log.info("fan %s%% from %s (PM2.5 %s%s)%s", pct, source, self.pm25_corrected,
                         ", night cap" if night else "", ": " + reason if reason else "")
            self._cmd1({"cmd": "fan", "pct": pct})
            self._fan_sent = (pct, now)
            self.stats["fan_cmds"] += 1

    def _pause_swing(self, now):
        self._swing_pause_until = now + float(self.c["swing_pause_s"])
        self._swing_tilt = None          # resume from wherever the aim left the louver

    def _decide_swing(self, now, mode, node1):
        """Louver (tilt servo): the LLM's mode while its advice is fresh, else swing when louver_swing is on.
        swing = step -limit..+limit and back (only with the fan at swing_min_fan_pct or more); up / down = hold
        +limit / -limit; stop = leave it. Never at night, off, survey or stop, nor right after aiming at a person."""
        c = self.c
        with self._lock:
            advice = self._fresh(self.ai_fan, now, c["llm_fan_valid_s"]) if c["llm_fan"] else None
            spoken = self.voice_louver if self.voice_louver and now - self.voice_louver[0] < c["voice_hold_s"] else None
        # spoken command (voice_hold_s) > LLM advice > config default
        llm = (advice or {}).get("louver") if c.get("llm_louver", True) else None
        wanted, why = (spoken[1], "voice") if spoken else (llm, "LLM")
        if wanted not in ("swing", "up", "down", "stop"):
            wanted, why = ("swing" if c["louver_swing"] else None), "config"
        if wanted == "swing" and float(c["swing_max_s"]) > 0:
            key = (why, spoken[0] if spoken and why == "voice" else None)   # a new "ส่าย" starts a new period
            if self._swing_key != key:
                self._swing_key, self._swing_started = key, now
            if now - self._swing_started >= float(c["swing_max_s"]):
                wanted, why = "stop", "swing %d min over" % (int(c["swing_max_s"]) // 60)
        else:
            self._swing_key = None
        if wanted != self.louver:
            log.info("louver %s -> %s (%s)", self.louver, wanted, why)
            self.louver, self._swing_tilt, self._louver_sent = wanted, None, (None, 0.0)
        if (wanted in (None, "stop") or not node1 or mode not in ("idle", "aim_person")
                or now < self._swing_pause_until or now - self._swing_at < float(c["swing_period_s"])):
            return
        limit = float(c["swing_limit_deg"])
        if wanted in ("up", "down"):
            t = limit if wanted == "up" else -limit
            sent_t, sent_at = self._louver_sent
            # once, and again if Node 1 reports another angle (it rebooted, or someone aimed it) - at most every 30 s
            if sent_t == t and (float(node1.get("tilt_deg") or 0.0) == t or now - sent_at < 30):
                return
            self._louver_sent = (t, now)
        else:
            if (self.fan_pct or 0) < int(c["swing_min_fan_pct"]):
                return
            if self._swing_tilt is None:             # (re)start: from Node 1's angle, towards the far side
                t = float(node1.get("tilt_deg") or 0.0)
                self._swing_dir = -1 if t > 0 else 1
            else:
                t = self._swing_tilt
            t += self._swing_dir * float(c["swing_step_deg"])
            if t >= limit or t <= -limit:
                t = clamp(t, -limit, limit)
                self._swing_dir = -self._swing_dir
            self._swing_tilt = t
        self._swing_at = now
        self.target = dict(self.target, tilt_deg=round(t, 1))
        self._cmd1({"cmd": "aim", "tilt_deg": round(t, 1)})   # tilt only: the pan stays where it is
        self.stats["swing_cmds"] += 1

    def _decide_aim(self, now, mode, vision, node1):
        if mode == "idle":
            if not self._idle_centred and self.c["idle_center"]:
                self.target = {"pan_deg": 0.0, "tilt_deg": 0.0}
                self._cmd1({"cmd": "aim", "pan_deg": 0.0, "tilt_deg": 0.0})
                self.stats["aim_cmds"] += 1
                self._idle_centred = True
                log.info("nobody for %d s: head back to the room centre", self.c["idle_after_s"])
            return
        self._idle_centred = False
        if mode != "aim_person" or not self.c["follow_person"] or not vision or not node1:
            return  # night keeps the last aim; survey belongs to vision.py
        persons = vision.get("persons") or []
        if not persons:
            return
        p = persons[0]
        ep, et = float(p.get("pan_err_deg") or 0.0), float(p.get("tilt_err_deg") or 0.0)
        ep *= float(self.c["aim_pan_sign"])
        db, step = float(self.c["aim_deadband_deg"]), float(self.c["aim_max_step_deg"])
        gain = float(self.c["aim_gain"])
        dp = 0.0 if abs(ep) < db else clamp(gain * ep, -step, step)
        dt = 0.0 if abs(et) < db else clamp(gain * et, -step, step)
        if not dp and not dt:
            return
        pan = clamp(float(node1.get("pan_deg") or 0.0) + dp, -PAN_LIMIT, PAN_LIMIT)
        tilt = clamp(float(node1.get("tilt_deg") or 0.0) + dt, -TILT_LIMIT, TILT_LIMIT)
        self.target = {"pan_deg": round(pan, 1), "tilt_deg": round(tilt, 1)}
        self._cmd1({"cmd": "aim", "pan_deg": self.target["pan_deg"], "tilt_deg": self.target["tilt_deg"]})
        self.stats["aim_cmds"] += 1
        self._pause_swing(now)

    def _decide_charge(self, now, node1, node2, seen):
        docked = bool(node2 and (node2.get("docked") or node2.get("plugged")))
        temp = node1.get("batt_temp_c") if node1 and isinstance(node1.get("batt_temp_c"), (int, float)) else None
        attended = seen is not None and now - seen < self.c["charge_person_window_s"]
        if not docked:
            block, reason = "docked", "not docked"
        elif not attended:
            block, reason = "nobody", "nobody seen for %d min" % (self.c["charge_person_window_s"] // 60)
        elif temp is None:
            block, reason = "temp_unknown", "battery temperature unknown"
        elif temp >= self.c["charge_max_temp_c"]:
            block, reason = "hot", "battery %.1f C" % temp
        else:
            block, reason = None, "person seen, battery %.1f C" % temp
        allowed = block is None
        self.charge_block = block
        changed = allowed != self.charge_allowed
        if reason != self.charge_reason:
            log.info("charge_allowed %s (%s)", allowed, reason)
        self.charge_allowed, self.charge_reason = allowed, reason
        if changed or now - self._charge_sent_at >= self.c["charge_refresh_s"]:
            self.mqtt.publish(TOPIC_NODE2_CMD, {"seq": self._seq2.next(), "ts": now_ts(),
                                                "charge_allowed": allowed, "reason": reason})
            self._charge_sent_at = now
            self.stats["charge_cmds"] += 1

    # --- alerts ---

    def _set_alert(self, kind, on, now, text=""):
        if on and kind not in self.active:
            self.active[kind] = {"type": kind, "level": LEVELS[kind], "title": TITLES[kind], "text": text,
                                 "since": int(now)}
            log.info("alert %s: %s", kind, text)
        elif on:
            self.active[kind]["text"] = text
        elif kind in self.active:
            del self.active[kind]
            log.info("alert %s cleared", kind)

    def _update_alerts(self, now, node1, node2, health, button):
        pm, limit = self.pm25_corrected, float(self._setting("pm_alert"))
        if pm is not None and pm > limit:
            if self._pm_high_since is None:
                self._pm_high_since = now
        elif pm is None or pm < 0.9 * limit:
            self._pm_high_since = None
        high_for = now - self._pm_high_since if self._pm_high_since is not None else 0
        # starts after pm_alert_min above the limit, ends only below 90 % of it (no flapping around the limit)
        on = self._pm_high_since is not None and (high_for >= self.c["pm_alert_min"] * 60 or "pm_high" in self.active)
        was_on = "pm_high" in self.active
        self._set_alert("pm_high", on, now, "PM2.5 %.0f µg/m³ เกิน %d นาน %d นาที" % (pm or 0, limit, high_for // 60))
        if was_on and not on and pm is not None:
            self._recovered_until = now + self.c["pm_recovered_show_s"]
        self._set_alert("pm_recovered", now < self._recovered_until, now, "PM2.5 %.0f µg/m³ กลับสู่ระดับปกติ" % (pm or 0))

        mode2 = (node2 or {}).get("mode")
        fault = (node2 or {}).get("fault")
        temp_refused = self.charge_block == "hot"
        hot_fault = mode2 == "FAULT" and fault == "over_temp"
        if temp_refused or hot_fault:
            self._charge_temp_clear_since = None
            self._set_alert("charge_cut_temp", True, now,
                            "หยุดชาร์จ: %s" % ("กล่องชาร์จร้อนเกิน" if hot_fault else self.charge_reason))
        elif "charge_cut_temp" in self.active:
            temp = (node1 or {}).get("batt_temp_c")
            if not isinstance(temp, (int, float)):
                temp = (node2 or {}).get("batt_temp_c")
            undocked = node2 and (node2.get("docked") is False or node2.get("plugged") is False)
            docked = node2 and (node2.get("docked") or node2.get("plugged"))
            cooled = isinstance(temp, (int, float)) and temp <= self.c["charge_max_temp_c"] - 2
            if node2 and (cooled or (undocked and not docked)):
                if self._charge_temp_clear_since is None:
                    self._charge_temp_clear_since = now
                if now - self._charge_temp_clear_since >= 30:
                    self._set_alert("charge_cut_temp", False, now)
            else:
                self._charge_temp_clear_since = None
        self._set_alert("charge_fault", mode2 == "FAULT" and not hot_fault, now, "กล่องชาร์จหยุดเพราะ%s" % FAULT_TH.get(fault, " " + str(fault)))
        pct = (node2 or {}).get("est_percent")
        self._set_alert("battery_low", isinstance(pct, (int, float)) and pct < self.c["battery_low_pct"], now,
                        "แบตเหลือ %s%%" % pct)
        self._set_alert("charge_full", mode2 == "FULL", now, "ชาร์จเต็มแล้ว ถอดสายได้")

        ratio = (health or {}).get("fan_rpm_ratio")
        if isinstance(ratio, (int, float)) and ratio < self.c["clogged_ratio"]:
            if self._clogged_since is None:
                self._clogged_since = now
        else:
            self._clogged_since = None
        clogged = self._clogged_since is not None and now - self._clogged_since >= self.c["clogged_for_s"]
        self._set_alert("filter_clogged", clogged, now, "รอบพัดลมเหลือ %d%% ของไส้กรองใหม่ ควรเปลี่ยนไส้กรอง"
                        % int((ratio or 0) * 100))
        self._set_alert("stop_pressed", button, now, "ปุ่มหยุดถูกกดค้างไว้ เครื่องหยุดพัดลมและมอเตอร์")
        with self._lock:
            boot = self._node1_boot
        rebooted = boot is not None and now - boot[0] < float(self.c["node1_reboot_show_s"])
        self._set_alert("node1_rebooted", rebooted, now,
                        "Node 1 รีสตาร์ท (%s) ตำแหน่งหัวอาจคลาดเคลื่อน หมุนหัวไปด้านหน้าแล้วสั่ง pan_zero"
                        % (boot[1] if boot else ""))


def main():
    from common.config import load_config
    from common.logging_setup import setup_logging
    from common.mqtt_client import MqttClient
    from common.service import run_until_signal

    cfg = load_config()
    setup_logging("decision", cfg)
    client = MqttClient("decision", cfg)
    client.start(wait=False)
    brain = Brain(cfg, client)
    brain.start()
    log.info("decision running")
    try:
        run_until_signal(lambda: log.info("mode %s fan %s charge %s alerts %s stats %s", brain.mode, brain.fan_pct,
                                          brain.charge_allowed, sorted(brain.active), brain.stats), tick_s=60)
    finally:
        brain.stop()
        client.stop()


if __name__ == "__main__":
    main()
