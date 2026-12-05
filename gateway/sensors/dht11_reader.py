"""DHT11 on Jetson header pin 7 (GPIO216): temperature + humidity -> ab/gw/env.

Wiring:  VCC -> pin 1 or 17 (3.3 V, never 5 V)   DATA -> pin 7   GND -> pin 6/9/14
         (10 kΩ DATA -> 3.3 V recommended; bare 4-pin DHT11 needs it)

The bit timing (26 vs 70 µs) is too fast for Python, so the sampling is done by a small C helper,
sensors/dht11_read.c, which needs root for /dev/mem. One-time install on the Jetson:

  sudo mkdir -p /usr/local/lib/airraikordee
  sudo gcc -O2 -Wall -o /usr/local/lib/airraikordee/dht11_read sensors/dht11_read.c
  echo 'eiclite ALL=(root) NOPASSWD: /usr/local/lib/airraikordee/dht11_read' | \
      sudo tee /etc/sudoers.d/airraikordee-dht11 && sudo chmod 440 /etc/sudoers.d/airraikordee-dht11
  sudo systemctl enable --now airraikordee@sensors.dht11_reader

Publishes ab/gw/env {ts, temp_c, rh, pressure_hpa: null} every `period_s` (same message as the BME280 reader;
run only one of the two). After `fail_alert_after` failed reads in a row it publishes one ab/gw/alert
(at most one per `alert_cooldown_s`), and logs when the sensor comes back.

Run on the Jetson from gateway/:  python3 -m sensors.dht11_reader
One-shot test:                    python3 -m sensors.dht11_reader --once
"""
import logging
import subprocess
import sys
import time

from common.protocol import TOPIC_GW_ALERT, TOPIC_GW_ENV, clean_json, now_ts

log = logging.getLogger("dht11")

DEFAULTS = {
    "binary": "/usr/local/lib/airraikordee/dht11_read",
    "use_sudo": True,
    "period_s": 3.0,          # DHT11 needs >= 1 s between reads
    "tries": 3,               # attempts per reading inside the helper (2 s apart)
    "timeout_s": 15.0,
    "temp_offset_c": 0.0,
    "fail_alert_after": 5,    # consecutive failed readings before an alert
    "alert_cooldown_s": 3600, # at least this long between two sensor alerts
}


def parse_output(text):
    """Helper stdout -> (temp_c, rh) or raises ValueError with the reason."""
    for line in (text or "").splitlines():
        parts = line.split()
        if parts and parts[0] == "OK" and len(parts) >= 3:
            temp_c, rh = float(parts[1]), float(parts[2])
            if not (-20.0 <= temp_c <= 80.0 and 0.0 <= rh <= 100.0):
                raise ValueError("out of range: %s" % line.strip())
            return temp_c, rh
        if parts and parts[0] == "FAIL":
            raise ValueError(line[4:].strip() or "FAIL")
    raise ValueError("no output from helper")


def make_env_msg(temp_c, rh, ts=None, temp_offset_c=0.0):
    return clean_json({
        "ts": now_ts() if ts is None else ts,
        "temp_c": round(temp_c + temp_offset_c, 1),
        "rh": round(rh, 1),
        "pressure_hpa": None,             # DHT11 has no pressure sensor
    })


def run_helper(cfg):
    cmd = [cfg["binary"], str(int(cfg["tries"]))]
    if cfg["use_sudo"]:
        cmd = ["sudo", "-n"] + cmd
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                       timeout=float(cfg["timeout_s"]), universal_newlines=True)
    if p.returncode not in (0, 2) and not p.stdout.strip():
        raise ValueError((p.stderr.strip() or "helper exit %d" % p.returncode)[:200])
    return p.stdout


class Dht11Reader(object):
    """Calls the helper and publishes ab/gw/env. `runner(cfg) -> stdout` is injectable for tests."""

    def __init__(self, cfg, mqtt, runner=None, clock=time.monotonic):
        c = dict(DEFAULTS)
        c.update((cfg or {}).get("dht11", {}) or {})
        self.cfg = c
        self.mqtt = mqtt
        self.runner = runner or run_helper
        self.fails = 0
        self.alerted = False
        self.clock = clock
        self.last_alert = None

    def step(self):
        """One reading. Returns the published message or None. Never raises."""
        try:
            temp_c, rh = parse_output(self.runner(self.cfg))
        except Exception as e:  # ValueError, timeout, missing binary/sudo rule
            self.fails += 1
            log.debug("DHT11 read failed (%d in a row): %s", self.fails, e)
            now = self.clock()
            # an intermittent wire recovers and fails again within minutes
            due = self.last_alert is None or now - self.last_alert >= float(self.cfg["alert_cooldown_s"])
            if self.fails >= int(self.cfg["fail_alert_after"]) and not self.alerted and due:
                self.alerted = True
                self.last_alert = now
                log.error("DHT11 not responding (%d failed reads): %s", self.fails, e)
                # Same contract as health.py: level must be info|warn|crit or the Firebase rules reject
                # the whole upload batch (401 Permission denied) and the uploader queue stalls.
                self.mqtt.publish(TOPIC_GW_ALERT, {"ts": now_ts(), "type": "sensor_fail", "level": "warn",
                                                   "title": "เซนเซอร์อุณหภูมิไม่ตอบ",
                                                   "text": "DHT11: %s" % e})
            return None
        if self.alerted:
            log.info("DHT11 back online")
        self.fails = 0
        self.alerted = False
        msg = make_env_msg(temp_c, rh, temp_offset_c=float(self.cfg["temp_offset_c"]))
        self.mqtt.publish(TOPIC_GW_ENV, msg, qos=0)
        return msg

    def run(self, stop):
        while not stop.is_set():
            self.step()
            stop.wait(float(self.cfg["period_s"]))


def main():
    import threading
    from common.config import load_config

    cfg = load_config()
    c = dict(DEFAULTS)
    c.update(cfg.get("dht11", {}) or {})

    if "--once" in sys.argv:
        try:
            t, h = parse_output(run_helper(c))
        except Exception as e:
            print("DHT11 read failed: %s" % e)
            sys.exit(1)
        print("temp %.1f C   rh %.1f %%" % (t + float(c["temp_offset_c"]), h))
        return

    from common.logging_setup import setup_logging
    from common.mqtt_client import MqttClient
    from common.service import run_until_signal

    setup_logging("dht11_reader", cfg)
    client = MqttClient("dht11_reader", cfg)
    client.start(wait=False)
    reader = Dht11Reader(cfg, client)
    stop = threading.Event()
    worker = threading.Thread(target=reader.run, args=(stop,), name="dht11")
    worker.daemon = True
    worker.start()
    log.info("dht11_reader running (%s, every %ss)", c["binary"], c["period_s"])
    try:
        run_until_signal()
    finally:
        stop.set()
        worker.join(2)
        client.stop()


if __name__ == "__main__":
    main()
