import type { FanMode } from "./backend";

export const FAN_TARGET_PCT: Record<FanMode, number | null> = { auto: null, quiet: 30, strong: 100 };
export const FAN_LABEL: Record<FanMode, string> = { auto: "อัตโนมัติ", quiet: "เบา", strong: "แรงสุด" };

export function fanRotationDurationMs(speed: number | null): number | null {
  if (speed == null || !Number.isFinite(speed) || speed <= 0) return null;
  const pct = Math.min(100, Math.max(20, speed));
  return 500 + (100 - pct) / 80 * 1900;
}
