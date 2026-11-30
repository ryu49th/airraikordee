import { useEffect, useState } from "react";
import type { Backend, House } from "./backend";

export function useHouse(be: Backend, id: string | null): House | null {
  const [h, setH] = useState<House | null>(null);
  useEffect(() => { setH(null); return id ? be.watchHouse(id, setH) : undefined; }, [be, id]);
  return h;
}
export function useNow(ms = 1000): number {
  const [n, setN] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { const t = setInterval(() => setN(Math.floor(Date.now() / 1000)), ms); return () => clearInterval(t); }, [ms]);
  return n;
}
