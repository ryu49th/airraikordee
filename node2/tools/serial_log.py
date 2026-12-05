"""Log Node 2's serial output with a timestamp on every line (24 h field test).

    python3 node2/tools/serial_log.py                         # /dev/ttyUSB0, 115200 -> node2_24h.log
    python3 node2/tools/serial_log.py /dev/ttyUSB0 node2_24h.log

Close the Arduino IDE serial monitor first (only one program can hold the port). Survives the USB cable being
pulled: it waits and reopens the port, and writes a "# port lost" / "# port open" line so the gap shows in the log.
Lines: "2026-12-05 21:30:01.123<TAB><line from Node 2>". Stop with Ctrl+C.
"""
import sys
import time

import serial

port = sys.argv[1] if len(sys.argv) > 1 else "/dev/ttyUSB0"
path = sys.argv[2] if len(sys.argv) > 2 else "node2_24h.log"


def stamp():
    t = time.time()
    return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(t)) + ".%03d" % (int(t * 1000) % 1000)


with open(path, "a", buffering=1, encoding="utf-8") as out:
    out.write("%s\t# start logging %s\n" % (stamp(), port))
    while True:
        try:
            # dsrdtr/rtscts off and DTR/RTS low: opening the port must not reset the ESP8266
            with serial.Serial(port, 115200, timeout=1, dsrdtr=False, rtscts=False) as s:
                s.dtr = False
                s.rts = False
                out.write("%s\t# port open\n" % stamp())
                while True:
                    line = s.readline()
                    if line:
                        out.write("%s\t%s\n" % (stamp(), line.decode("utf-8", "replace").rstrip("\r\n")))
        except KeyboardInterrupt:
            out.write("%s\t# stop logging\n" % stamp())
            break
        except (serial.SerialException, OSError) as e:
            out.write("%s\t# port lost: %s\n" % (stamp(), e))
            time.sleep(2)
