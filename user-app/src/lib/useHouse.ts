import { useEffect, useState } from "react";
import type { Backend, BackendError, House } from "./backend";

export function useHouse(be: Backend, id: string | null): { house: House | null; error: BackendError | null } {
  const [h, setH] = useState<House | null>(null);
  const [error, setError] = useState<BackendError | null>(null);
  useEffect(() => { setH(null); setError(null); return id ? be.watchHouse(id, (next) => { setH(next); setError(null); }, setError) : undefined; }, [be, id]);
  return { house: h, error };
}
export function useNow(ms = 1000): number {
  const [n, setN] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { const t = setInterval(() => setN(Math.floor(Date.now() / 1000)), ms); return () => clearInterval(t); }, [ms]);
  return n;
}
