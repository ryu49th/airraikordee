import { useEffect, useRef } from "react";

export function Airflow({ speed, color, paused = false }: { speed: number; color: string; paused?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ speed, color, paused });
  live.current = { speed, color, paused };
  useEffect(() => {
    const cv = ref.current!;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const g = cv.getContext("2d")!;
    const dpr = Math.min(2, devicePixelRatio || 1);
    let w = 0, h = 0, raf = 0;
    const size = () => { w = cv.clientWidth; h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size();
    const ro = new ResizeObserver(size); ro.observe(cv);
    const N = 38;
    const ps = Array.from({ length: N }, () => ({ x: Math.random() * (cv.clientWidth || 400), y: Math.random() * (cv.clientHeight || 800), r: 1 + Math.random() * 2.2, v: 0.4 + Math.random(), a: 0.08 + Math.random() * 0.18 }));
    const frame = () => {
      const { speed: sp, color: col, paused: stop } = live.current;
      if (stop) { raf = requestAnimationFrame(frame); return; }
      g.clearRect(0, 0, w, h);
      for (const p of ps) {
        p.y -= p.v * (0.15 + sp / 60); p.x += Math.sin((p.y + p.r * 50) / 60) * 0.25;
        if (p.y < -8) { p.y = h + 8; p.x = Math.random() * w; }
        g.beginPath(); g.arc(p.x % w, p.y, p.r, 0, 6.283); g.fillStyle = col; g.globalAlpha = p.a; g.fill();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}
