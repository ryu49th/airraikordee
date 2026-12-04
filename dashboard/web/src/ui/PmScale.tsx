const SEG = [
  { key: "very_good", from: 0, to: 15 }, { key: "good", from: 15, to: 25 }, { key: "moderate", from: 25, to: 37.5 },
  { key: "unhealthy_sensitive", from: 37.5, to: 75 }, { key: "unhealthy", from: 75, to: 100 },
];
export function PmScale({ value, threshold }: { value: number | null; threshold?: number | null }) {
  const pos = (v: number) => `${Math.min(100, Math.max(0, v))}%`;
  return (
    <div className="relative pt-3" aria-hidden="true">
      <div className="relative">
        <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
          {SEG.map((s) => <div key={s.key} style={{ width: `${s.to - s.from}%`, background: `var(--band-${s.key})`, opacity: 0.85 }} />)}
        </div>
        {/* the threshold tick is anchored to the bar, so it never crosses the labels below */}
        {threshold ? <div className="absolute -top-1 h-4 w-px bg-text/70" style={{ left: pos(threshold) }} /> : null}
      </div>
      {value !== null && (
        <div className="absolute top-0 -translate-x-1/2 transition-[left] duration-700" style={{ left: pos(value) }}>
          <div className="mx-auto h-0 w-0 border-x-[6px] border-t-[8px] border-x-transparent border-t-text" />
        </div>
      )}
      <div className="num mt-2 flex justify-between text-xs text-muted"><span>0</span><span>25</span><span>50</span><span>75</span><span>100+</span></div>
      {threshold ? <p className="num mt-1 text-xs text-muted">เส้นขีด = เกณฑ์แจ้งเตือน {threshold}</p> : null}
    </div>
  );
}
