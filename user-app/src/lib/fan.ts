import type { FanMode } from "./backend";

export const FAN_TARGET_PCT: Record<FanMode, number | null> = { auto: null, quiet: 20, strong: 100 };
