"""Tell Node 1 where the head points now, without moving it (it has no limit switch: after a reboot it counts
from 0 wherever the head is).

Turn the head to face the front by hand (power off the stepper or press the stop button first), then on the
Jetson from gateway/:

  python3 -m tools.pan_zero          # the head faces the front now: this is 0 deg
  python3 -m tools.pan_zero 35       # the head points 35 deg to the right now

decision.py sends {"cmd": "pan_zero", "pan_deg": ...} to Node 1 and clears the "Node 1 restarted" alert.
"""
import sys
import time

from common.protocol import TOPIC_GW_UI_CMD, now_ts


def main():
    from common.config import load_config
    from common.mqtt_client import MqttClient

    deg = float(sys.argv[1]) if len(sys.argv) > 1 else 0.0
    client = MqttClient("pan_zero", load_config())
    client.start(wait=True)
    client.publish(TOPIC_GW_UI_CMD, {"ts": now_ts(), "cmd": "pan_zero", "pan_deg": deg, "source": "cli"})
    time.sleep(1.0)
    client.stop()
    print("pan_zero %.1f deg sent" % deg)


if __name__ == "__main__":
    main()
