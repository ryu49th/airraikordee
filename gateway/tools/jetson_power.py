"""Jetson Nano power from its onboard INA3221, published for the 24 h field test (AIR-23).

The Jetson ran from its own 5 V adapter during the field test, so the dock's INA226 does not see it. Total unit
power = dock (ab/node2/telemetry voltage x current_a) + Jetson (this topic, POM_5V_IN). metrics_recorder stores it.

  ab/gw/power {ts, in_mw, in_mv, in_ma, gpu_mw, cpu_mw}    every period_s (2 s)

The sysfs files are root-only, so run it as root from gateway/:
  sudo python3 -m tools.jetson_power
"""
import glob
import logging
import os
import sys
import threading

from common.protocol import now_ts

log = logging.getLogger("jetson_power")

TOPIC = "ab/gw/power"
PERIOD_S = 2.0


def find_device():
    for d in glob.glob("/sys/bus/i2c/drivers/ina3221x/*/iio:device*"):
        if os.path.exists(os.path.join(d, "rail_name_0")):
            return d
    return None


def read_rails(d):
    """{rail name: (mV, mA, mW)} from the INA3221 sysfs files."""
    def val(name):
        with open(os.path.join(d, name)) as f:
            return f.read().strip()
    out = {}
    for i in range(3):
        out[val("rail_name_%d" % i)] = tuple(int(val("in_%s%d_input" % (k, i))) for k in ("voltage", "current", "power"))
    return out


def message(rails):
    mv, ma, mw = rails.get("POM_5V_IN", (None, None, None))
    return {"ts": now_ts(), "in_mw": mw, "in_mv": mv, "in_ma": ma,
            "gpu_mw": rails.get("POM_5V_GPU", (0, 0, None))[2], "cpu_mw": rails.get("POM_5V_CPU", (0, 0, None))[2]}


def main():
    from common.config import load_config
    from common.logging_setup import setup_logging
    from common.mqtt_client import MqttClient

    d = find_device()
    if d is None:
        sys.exit("no INA3221 found (not a Jetson Nano?)")
    if "--once" in sys.argv:
        print(message(read_rails(d)))
        return
    cfg = load_config()
    setup_logging("jetson_power", cfg)
    client = MqttClient("jetson_power", cfg)
    client.start(wait=False)
    log.info("jetson_power running: %s -> %s every %ss", d, TOPIC, PERIOD_S)
    stop = threading.Event()
    try:
        while not stop.wait(PERIOD_S):
            try:
                client.publish(TOPIC, message(read_rails(d)), qos=0)
            except (IOError, OSError, ValueError) as e:
                log.warning("read failed: %s", e)
    finally:
        client.stop()


if __name__ == "__main__":
    main()
