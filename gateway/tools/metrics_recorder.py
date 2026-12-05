"""Record every MQTT message during a test into SQLite, for the metrics table (AIR-23, AIR-77).

Run on the Jetson from gateway/ for the whole test (field test, failure test, demo rehearsal):
    nohup python3 -m tools.metrics_recorder > /tmp/metrics_recorder.log 2>&1 &
then build the tables with:
    python3 -m tools.metrics_report                      # whole recording
    python3 -m tools.metrics_report --last 24h           # or a window
The file is data_dir/metrics.db (gateway/data/metrics.db on a laptop). Each row is (received time, topic, JSON).

To keep a 24 h test small: voice audio frames are not stored, and ab/gw/vision (5 Hz) is kept at most once a
second (and on every change of person_present). Everything else is stored as it arrives.
"""
import json
import logging
import os
import sqlite3
import threading
import time

log = logging.getLogger("metrics_recorder")

SKIP = ("ab/node1/audio",)
THROTTLE_S = {"ab/gw/vision": 1.0}


class Recorder(object):
    def __init__(self, path, clock=time.time):
        self.clock = clock
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False, timeout=10)
        self._db.execute("CREATE TABLE IF NOT EXISTS msgs (t REAL, topic TEXT, payload TEXT)")
        self._db.execute("CREATE INDEX IF NOT EXISTS msgs_topic_t ON msgs (topic, t)")
        self._db.commit()
        self._last = {}
        self._pending = 0
        self.count = 0

    def on_message(self, topic, msg):
        if topic.startswith(SKIP):
            return
        now = self.clock()
        limit = THROTTLE_S.get(topic)
        if limit:
            last_t, last_person = self._last.get(topic, (None, None))
            person = msg.get("person_present")
            if last_t is not None and now - last_t < limit and person == last_person:
                return
            self._last[topic] = (now, person)
        with self._lock:
            self._db.execute("INSERT INTO msgs VALUES (?, ?, ?)",
                             (now, topic, json.dumps(msg, ensure_ascii=False, separators=(",", ":"))))
            self._pending += 1
            self.count += 1
            if self._pending >= 50:
                self.flush_locked()

    def flush_locked(self):
        self._db.commit()
        self._pending = 0

    def flush(self):
        with self._lock:
            self.flush_locked()


def default_path(cfg):
    from common.config import writable_dir
    return os.path.join(writable_dir(cfg.get("data_dir", "/var/lib/airraikordee"), "data"), "metrics.db")


def main():
    import argparse

    from common.config import load_config
    from common.logging_setup import setup_logging
    from common.mqtt_client import MqttClient
    from common.service import run_until_signal

    ap = argparse.ArgumentParser(description="Record MQTT traffic for the metrics table")
    ap.add_argument("--db", help="SQLite file (default data_dir/metrics.db)")
    args = ap.parse_args()
    cfg = load_config()
    setup_logging("metrics_recorder", cfg)
    path = args.db or default_path(cfg)
    rec = Recorder(path)
    client = MqttClient("metrics_recorder", cfg)
    client.subscribe("ab/#", rec.on_message, qos=0)
    client.start(wait=False)
    log.info("recording ab/# into %s", path)

    def tick():
        rec.flush()
        log.info("%d messages recorded", rec.count)
    try:
        run_until_signal(tick, tick_s=30)
    finally:
        rec.flush()
        client.stop()


if __name__ == "__main__":
    main()
