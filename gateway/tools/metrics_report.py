"""Metrics table for the report, from a tools.metrics_recorder database (AIR-23, AIR-77).

    python3 -m tools.metrics_report                     # whole recording, Markdown to stdout
    python3 -m tools.metrics_report --last 24h          # only the last 24 h (also 30m, 2h, 3d)
    python3 -m tools.metrics_report --db other.db --csv out/   # also one CSV per section

Sections (each line says how it was measured, so it can go into the report as is):
  1 Data link      per node: messages, median interval, packet delivery from seq gaps, online time, longest gap
  2 Commands       Jetson -> node command to ACK latency (median / p95 / max) and ACK rate, per command
  3 Closed loop    PM2.5 enters a higher fan band -> fan command (decision) -> Node 1 reports the new fan %
  4 Charging       Node 2 mode time, charge_allowed changes, charging while not allowed (rule 4.3), temperatures
  5 Gateway        uploader backlog, Jetson CPU / RAM / disk
  6 Alerts         count per type (one-off ab/gw/alert + new types in ab/gw/state)
  7 Voice          commands, success rate, wake -> reply latency
  8 Dust cause     answers per cause and source (rules / cloud)
"""
import argparse
import csv
import json
import os
import re
import sqlite3
import time

UINT32 = 2 ** 32
OFFLINE_GAP_S = 30.0
ALLOW_TIMEOUT_S = 60.0          # Node 2 stops by itself this long after the last charge_allowed
DEFAULT_TABLE = [[15, 25], [35, 45], [55, 70], [100000, 100]]


# --- small helpers ---------------------------------------------------------------------------------

def pct(values, p):
    if not values:
        return None
    v = sorted(values)
    k = (len(v) - 1) * p / 100.0
    lo, hi = int(k), min(int(k) + 1, len(v) - 1)
    return v[lo] + (v[hi] - v[lo]) * (k - lo)


def fmt(x, unit="", digits=2):
    if x is None:
        return "–"
    if isinstance(x, float):
        x = round(x, digits)
    return "%s%s" % (x, unit)


def dist(values, unit=" s"):
    """'median / p95 / max (n)' for a list of numbers."""
    if not values:
        return "–"
    return "%s / %s / %s (n=%d)" % (fmt(pct(values, 50), unit), fmt(pct(values, 95), unit), fmt(max(values), unit),
                                    len(values))


def band(pm, table):
    for upper, fan in table:
        if pm <= upper:
            return int(fan)
    return int(table[-1][1])


def parse_window(text):
    m = re.match(r"^(\d+(?:\.\d+)?)([smhd])$", text or "")
    if not m:
        raise argparse.ArgumentTypeError("use e.g. 30m, 2h, 24h, 3d")
    return float(m.group(1)) * {"s": 1, "m": 60, "h": 3600, "d": 86400}[m.group(2)]


# --- loading --------------------------------------------------------------------------------------

def load(db_path, since=None):
    con = sqlite3.connect(db_path)
    q = "SELECT t, topic, payload FROM msgs"
    args = ()
    if since is not None:
        q += " WHERE t >= ?"
        args = (since,)
    rows = []
    for t, topic, payload in con.execute(q + " ORDER BY t", args):
        try:
            rows.append((t, topic, json.loads(payload)))
        except ValueError:
            continue
    con.close()
    return rows


def by_topic(rows, *topics):
    return [(t, m) for t, top, m in rows if top in topics]


# --- sections -------------------------------------------------------------------------------------

def link_section(rows, start, end):
    out = []
    for node, topics in (("node1", ("ab/node1/telemetry", "ab/node1/event")), ("node2", ("ab/node2/telemetry",))):
        msgs = by_topic(rows, *topics)
        tel = [t for t, _ in by_topic(rows, topics[0])]
        received, lost, last = 0, 0, None
        for _, m in msgs:
            seq = m.get("seq")
            if not isinstance(seq, int):
                continue
            received += 1
            if last is not None:
                diff = (seq - last) % UINT32
                if 0 < diff <= 1000:
                    lost += diff - 1
            last = seq
        gaps = [b - a for a, b in zip(tel, tel[1:])]
        span = (end - start) if end > start else 0
        offline = sum(g for g in gaps if g > OFFLINE_GAP_S)
        if tel:
            offline += max(0.0, tel[0] - start - OFFLINE_GAP_S) + max(0.0, end - tel[-1] - OFFLINE_GAP_S)
        online = 100.0 * (span - offline) / span if span and tel else None
        delivery = 100.0 * received / (received + lost) if received else None
        out += [
            ("%s messages received" % node, len(msgs), "telemetry + events in the window"),
            ("%s median telemetry interval" % node, fmt(pct(gaps, 50), " s"), "spec: node1 1 s, node2 2 s"),
            ("%s packet delivery" % node, fmt(delivery, " %"), "%d received, %d lost (gaps in seq)" % (received, lost)),
            ("%s online time" % node, fmt(online, " %"), "offline = no telemetry for more than %d s" % OFFLINE_GAP_S),
            ("%s longest gap" % node, fmt(max(gaps) if gaps else None, " s"), ""),
        ]
    return out


def ack_latencies(rows, node):
    """[(cmd name, latency or None)] matching each command to the first ACK with its seq within 5 s."""
    cmds = [(t, m) for t, m in by_topic(rows, "ab/%s/cmd" % node) if "seq" in m]
    acks = [(t, m.get("ack_seq")) for t, m in by_topic(rows, "ab/%s/ack" % node)]
    used = set()
    out = []
    for t, m in cmds:
        lat = None
        for i, (ta, seq) in enumerate(acks):
            if ta < t or i in used:
                continue
            if ta - t > 5.0:
                break
            if seq == m["seq"]:
                used.add(i)
                lat = ta - t
                break
        name = m.get("cmd") or ("charge_allowed" if "charge_allowed" in m else "?")
        out.append((name, lat))
    return out


def command_section(rows):
    out = []
    for node in ("node1", "node2"):
        lats = ack_latencies(rows, node)
        if not lats:
            out.append(("%s commands" % node, 0, "no commands recorded"))
            continue
        ok = [l for _, l in lats if l is not None]
        out.append(("%s command -> ACK latency" % node, dist(ok), "median / p95 / max, Jetson MQTT -> ACK back"))
        out.append(("%s ACK rate" % node, fmt(100.0 * len(ok) / len(lats), " %"),
                    "%d of %d commands acknowledged within 5 s" % (len(ok), len(lats))))
        for name in sorted(set(n for n, _ in lats)):
            got = [l for n, l in lats if n == name and l is not None]
            total = len([1 for n, _ in lats if n == name])
            out.append(("  %s %s" % (node, name), dist(got), "%d/%d acked" % (len(got), total)))
    return out


def closed_loop_section(rows, table, hysteresis=3.0):
    pm = [(t, m["pm25_corrected"]) for t, m in by_topic(rows, "ab/gw/state")
          if isinstance(m.get("pm25_corrected"), (int, float))]
    source = "ab/gw/state pm25_corrected"
    if not pm:
        pm = [(t, m["pm25"]) for t, m in by_topic(rows, "ab/node1/telemetry") if isinstance(m.get("pm25"), (int, float))]
        source = "ab/node1/telemetry pm25 (no decision state recorded)"
    fan_cmds = [(t, m["pct"]) for t, m in by_topic(rows, "ab/node1/cmd") if m.get("cmd") == "fan" and "pct" in m]
    fan_tel = [(t, m["fan_pct"]) for t, m in by_topic(rows, "ab/node1/telemetry")
               if isinstance(m.get("fan_pct"), (int, float))]
    decide, actuate, total_lat, missed, events = [], [], [], 0, 0
    prev = None
    end = rows[-1][0] if rows else 0
    for t, v in pm:
        b = band(v, table)
        if prev is not None and b < prev:
            b = max(b, band(v + hysteresis, table))   # same step-down rule as decision.py
        running = [p for tc, p in fan_cmds if tc < t - 0.5]   # decision publishes the fan command just before its state
        if prev is not None and b > prev and end - t >= 120 and (not running or running[-1] < b):
            events += 1
            cmd = next((tc for tc, p in fan_cmds if tc >= t - 1.0 and tc - t <= 120 and p >= b), None)
            if cmd is None:
                missed += 1
            else:
                decide.append(max(0.0, cmd - t))
                done = next((tt for tt, f in fan_tel if tt >= cmd and f >= b), None)
                if done is not None:
                    actuate.append(done - cmd)
                    total_lat.append(done - t)
        prev = b
    span_h = (fan_cmds[-1][0] - fan_cmds[0][0]) / 3600.0 if len(fan_cmds) > 1 else 0
    changes = sum(1 for a, b in zip(fan_cmds, fan_cmds[1:]) if a[1] != b[1])
    return [
        ("fan speed changes", "%d (%s per hour)" % (changes, fmt(changes / span_h if span_h else None, "", 1)),
         "%d fan commands incl. the 60 s resend; many changes per hour = fan flapping" % len(fan_cmds)),
        ("PM rises into a higher fan band", events, "from %s while the fan ran slower; fan table %s"
         % (source, table)),
        ("PM -> fan command (decision)", dist(decide), "median / p95 / max"),
        ("fan command -> Node 1 reports new fan %", dist(actuate), "actuation, from telemetry fan_pct"),
        ("PM -> fan running faster (end to end)", dist(total_lat), ""),
        ("band rises with no fan command within 120 s", missed, "manual fan mode or stop button also count here"),
    ]


def charging_section(rows):
    tel = by_topic(rows, "ab/node2/telemetry")
    cmds = [(t, bool(m.get("charge_allowed")), m.get("reason")) for t, m in by_topic(rows, "ab/node2/cmd")
            if "charge_allowed" in m]
    modes = {}
    for (t, m), nxt in zip(tel, tel[1:] + [(None, None)]):
        if nxt[0] is not None and nxt[0] - t <= OFFLINE_GAP_S:
            modes[m.get("mode") or "?"] = modes.get(m.get("mode") or "?", 0.0) + (nxt[0] - t)
    changes = sum(1 for a, b in zip(cmds, cmds[1:]) if a[1] != b[1])
    unsafe = 0
    for t, m in tel:
        if m.get("mode") != "CHARGING" and not m.get("charging"):
            continue
        last = [c for c in cmds if c[0] <= t]
        allowed = last[-1][1] if last else False
        last_true = max([c[0] for c in last if c[1]] or [None]) if last else None
        if not allowed and (last_true is None or t - last_true > ALLOW_TIMEOUT_S + 10):
            unsafe += 1
    batt = [m["batt_temp_c"] for _, m in by_topic(rows, "ab/node1/telemetry") if isinstance(m.get("batt_temp_c"), (int, float))]
    box = [m["temp_c"] for _, m in tel if isinstance(m.get("temp_c"), (int, float))]
    reasons = {}
    for _, a, r in cmds:
        if not a:
            key = re.sub(r"[\d.]+", "#", r or "?")
            reasons[key] = reasons.get(key, 0) + 1
    out = [("time per Node 2 mode", ", ".join("%s %.1f min" % (k, v / 60) for k, v in sorted(modes.items())) or "–", "")]
    out += [
        ("charge_allowed changes", changes, "%d charge_allowed messages" % len(cmds)),
        ("charging while not allowed", unsafe, "Node 2 telemetry CHARGING more than %d s after the last allowed=true "
                                               "(rule 4.3, must be 0)" % (ALLOW_TIMEOUT_S + 10)),
        ("max battery temperature", fmt(max(batt) if batt else None, " °C"), "Node 1 NTC; limit 45 °C"),
        ("max charger box temperature", fmt(max(box) if box else None, " °C"), "DS18B20; limit 60 °C"),
        ("refusal reasons", ", ".join("%s ×%d" % kv for kv in sorted(reasons.items())) or "–", ""),
    ]
    return out


def gateway_section(rows):
    up = by_topic(rows, "ab/gw/uploader")
    pend = [m["outbox_pending"] for _, m in up if isinstance(m.get("outbox_pending"), (int, float))]
    errors = sum(1 for _, m in up if m.get("last_error"))
    h = [m for _, m in by_topic(rows, "ab/gw/health")]

    def col(name):
        return [m[name] for m in h if isinstance(m.get(name), (int, float))]
    cpu, ram, disk = col("cpu_temp_c"), col("ram_pct"), col("disk_pct")
    return [
        ("uploader backlog max", fmt(max(pend) if pend else None, " rows"), "rows waiting in the SQLite outbox (E4)"),
        ("uploader reports with an error", errors, "of %d stats messages" % len(up)),
        ("Jetson CPU temperature", "%s avg, %s max" % (fmt(sum(cpu) / len(cpu) if cpu else None, " °C", 1),
                                                       fmt(max(cpu) if cpu else None, " °C", 1)), ""),
        ("Jetson RAM max", fmt(max(ram) if ram else None, " %"), ""),
        ("Jetson disk max", fmt(max(disk) if disk else None, " %"), ""),
    ]


def alert_section(rows):
    counts = {}
    for _, m in by_topic(rows, "ab/gw/alert"):
        k = m.get("type") or "?"
        counts[k] = counts.get(k, 0) + 1
    active = set()
    for _, m in by_topic(rows, "ab/gw/state"):
        now = set((a.get("type") if isinstance(a, dict) else a) for a in m.get("alerts") or [])
        for k in now - active:
            counts[k] = counts.get(k, 0) + 1
        active = now
    if not counts:
        return [("alerts", 0, "")]
    return [(k, v, "") for k, v in sorted(counts.items(), key=lambda kv: -kv[1])]


def voice_section(rows):
    v = [m for _, m in by_topic(rows, "ab/gw/voice")]
    if not v:
        return [("voice commands", 0, "")]
    ok = [m for m in v if m.get("ok")]
    lat = [m["latency_s"] for m in v if isinstance(m.get("latency_s"), (int, float))]
    src = {}
    for m in v:
        src[m.get("source") or "?"] = src.get(m.get("source") or "?", 0) + 1
    intents = {}
    for m in v:
        intents[m.get("intent") or "none"] = intents.get(m.get("intent") or "none", 0) + 1
    return [
        ("voice commands", len(v), ", ".join("%s %d" % kv for kv in sorted(src.items()))),
        ("understood", fmt(100.0 * len(ok) / len(v), " %"), ", ".join("%s %d" % kv for kv in sorted(intents.items()))),
        ("wake -> reply", dist(lat), "median / p95 / max"),
        ("wake words", len([1 for _, m in by_topic(rows, "ab/node1/event") if m.get("type") == "wake"]), ""),
    ]


def cause_section(rows):
    c = {}
    for _, m in by_topic(rows, "ab/gw/cause"):
        k = (m.get("cause") or "?", m.get("source") or "?")
        c[k] = c.get(k, 0) + 1
    if not c:
        return [("dust-cause answers", 0, "")]
    return [("%s (%s)" % k, v, "") for k, v in sorted(c.items(), key=lambda kv: -kv[1])]


SECTIONS = [("1. Data link", link_section), ("2. Commands", command_section),
            ("3. Closed loop: PM2.5 -> fan", closed_loop_section), ("4. Charging (safety rule 4.3)", charging_section),
            ("5. Gateway", gateway_section), ("6. Alerts", alert_section), ("7. Voice", voice_section),
            ("8. Dust cause", cause_section)]


def build(rows, table=None, start=None, end=None, hysteresis=3.0):
    table = table or DEFAULT_TABLE
    start = rows[0][0] if start is None and rows else (start or 0)
    end = rows[-1][0] if end is None and rows else (end or 0)
    result = []
    for title, fn in SECTIONS:
        if fn is link_section:
            lines = fn(rows, start, end)
        elif fn is closed_loop_section:
            lines = fn(rows, table, hysteresis)
        else:
            lines = fn(rows)
        result.append((title, lines))
    return result, start, end


def markdown(result, start, end, n):
    span_h = (end - start) / 3600.0 if end > start else 0
    out = ["# AirRaiKorDee metrics", "",
           "Recording %s to %s (%.1f h), %d messages." % (time.strftime("%Y-%m-%d %H:%M", time.localtime(start)),
                                                          time.strftime("%Y-%m-%d %H:%M", time.localtime(end)),
                                                          span_h, n), ""]
    for title, lines in result:
        out += ["## " + title, "", "| Metric | Value | How |", "|---|---|---|"]
        out += ["| %s | %s | %s |" % (a, b, c) for a, b, c in lines]
        out.append("")
    return "\n".join(out)


def write_csv(result, folder):
    if not os.path.isdir(folder):
        os.makedirs(folder)
    for title, lines in result:
        name = re.sub(r"[^a-z0-9]+", "_", title.lower()).strip("_") + ".csv"
        with open(os.path.join(folder, name), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["metric", "value", "how"])
            w.writerows(lines)


def main():
    ap = argparse.ArgumentParser(description="Metrics table from a metrics_recorder database")
    ap.add_argument("--db", help="SQLite file (default data_dir/metrics.db)")
    ap.add_argument("--last", type=parse_window, help="only this much before the end, e.g. 24h")
    ap.add_argument("--csv", metavar="FOLDER", help="also write one CSV per section")
    args = ap.parse_args()

    from common.config import load_config
    cfg = load_config()
    if args.db:
        path = args.db
    else:
        from tools.metrics_recorder import default_path
        path = default_path(cfg)
    if not os.path.isfile(path):
        raise SystemExit("no recording at %s: run python3 -m tools.metrics_recorder during the test" % path)
    since = None
    if args.last:
        con = sqlite3.connect(path)
        last_t = con.execute("SELECT MAX(t) FROM msgs").fetchone()[0]
        con.close()
        since = (last_t or 0) - args.last
    rows = load(path, since)
    if not rows:
        raise SystemExit("no messages in that window")
    d = cfg.get("decision") or {}
    result, start, end = build(rows, d.get("fan_table") or DEFAULT_TABLE,
                               hysteresis=float(d.get("fan_hysteresis_ugm3", 3)))
    print(markdown(result, start, end, len(rows)))
    if args.csv:
        write_csv(result, args.csv)


if __name__ == "__main__":
    main()
