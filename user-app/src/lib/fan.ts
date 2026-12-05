import type { FanMode } from "./backend";

export const FAN_TARGET_PCT: Record<FanMode, number | null> = { auto: null, quiet: 30, strong: 100 };
export const FAN_LABEL: Record<FanMode, string> = { auto: "อัตโนมัติ", quiet: "เบา", strong: "แรงสุด" };
