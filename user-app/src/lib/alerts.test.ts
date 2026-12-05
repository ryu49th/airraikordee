import { describe, expect, it } from "vitest";
import { groupAlerts } from "./alerts";
import type { AlertRow } from "./backend";

const row = (id: string, ts: number, type: string, text = "DHT11: no valid frame (check DATA wire / sensor)"): AlertRow =>
  ({ id, ts, type, level: "warn", title: "เซนเซอร์อุณหภูมิไม่ตอบ", text });

describe("groupAlerts", () => {
  it("folds repeats into one card and keeps the diagnostic out of the user text", () => {
    const [group, ...rest] = groupAlerts([row("c", 900, "sensor_fail"), row("b", 600, "sensor_fail"), row("a", 100, "sensor_fail")]);
    expect(rest).toEqual([]);
    expect(group).toMatchObject({ count: 3, firstTs: 100, lastTs: 900 });
    expect(group.title + group.text).not.toMatch(/[A-Za-z]/);
    expect(group.detail).toContain("no valid frame");
  });
  it("keeps other types and old episodes apart", () => {
    const groups = groupAlerts([row("c", 90000, "sensor_fail"), row("b", 89000, "pm_high", "PM2.5 40"), row("a", 100, "sensor_fail")]);
    expect(groups.map((g) => g.count)).toEqual([1, 1, 1]);
    expect(groups[1].detail).toBeNull();
  });
});
