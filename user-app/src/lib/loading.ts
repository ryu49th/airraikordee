import { useEffect, useRef, useState } from "react";

export const SHOW_AFTER_MS = 300;
export const SHOW_MIN_MS = 400;
export const SLOW_AT_MS = 4000;
export const LONG_AT_MS = 10000;
export const DEVICE_ACK_MS = 60000;

export type Wait = "fast" | "slow" | "long";

// delay the spinner and keep it visible briefly to avoid flicker
export function createDelayed(onChange: (visible: boolean) => void, after = SHOW_AFTER_MS, min = SHOW_MIN_MS) {
  let visible = false, shownAt = 0;
  let showT: ReturnType<typeof setTimeout> | undefined, hideT: ReturnType<typeof setTimeout> | undefined;
  const emit = (v: boolean) => { if (v !== visible) { visible = v; onChange(v); } };
  return {
    set(active: boolean) {
      if (active) {
        clearTimeout(hideT); hideT = undefined;
        if (!visible && showT === undefined) showT = setTimeout(() => { showT = undefined; shownAt = Date.now(); emit(true); }, after);
      } else {
        clearTimeout(showT); showT = undefined;
        if (visible && hideT === undefined) hideT = setTimeout(() => { hideT = undefined; emit(false); }, Math.max(0, min - (Date.now() - shownAt)));
      }
    },
    stop() { clearTimeout(showT); clearTimeout(hideT); showT = hideT = undefined; },
  };
}

export function createSlow(onChange: (w: Wait) => void, slow = SLOW_AT_MS, long = LONG_AT_MS) {
  let t1: ReturnType<typeof setTimeout> | undefined, t2: ReturnType<typeof setTimeout> | undefined;
  const clear = () => { clearTimeout(t1); clearTimeout(t2); t1 = t2 = undefined; };
  return {
    set(active: boolean) {
      clear();
      onChange("fast");
      if (!active) return;
      t1 = setTimeout(() => onChange("slow"), slow);
      t2 = setTimeout(() => onChange("long"), long);
    },
    stop: clear,
  };
}

export function useDelayed(active: boolean, after = SHOW_AFTER_MS, min = SHOW_MIN_MS): boolean {
  const [visible, setVisible] = useState(false);
  // keep one controller across active changes so the spinner's start time survives
  const ctl = useRef<ReturnType<typeof createDelayed>>(undefined);
  useEffect(() => {
    ctl.current = createDelayed(setVisible, after, min);
    return () => ctl.current?.stop();
  }, [after, min]);
  useEffect(() => { ctl.current?.set(active); }, [active, after, min]);
  return visible;
}

export function useSlow(active: boolean, slow = SLOW_AT_MS, long = LONG_AT_MS): Wait {
  const [wait, setWait] = useState<Wait>("fast");
  useEffect(() => {
    const c = createSlow(setWait, slow, long);
    c.set(active);
    return c.stop;
  }, [active, slow, long]);
  return wait;
}

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export function commandAck(sentAt: number, now: number, confirmed: boolean): "confirmed" | "waiting" | "silent" {
  if (confirmed) return "confirmed";
  return now - sentAt >= DEVICE_ACK_MS ? "silent" : "waiting";
}

export function staleAge(updatedAt: number, now: number): string {
  const s = Math.max(0, Math.round(now - updatedAt));
  if (s < 60) return "เมื่อสักครู่";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} นาทีก่อน`;
  return `${Math.floor(m / 60)} ชม.ก่อน`;
}
