import clsx from "clsx";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export const Card = ({ title, action, className, children }: { title?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) => (
  <section className={clsx("rounded-2xl border border-line bg-surface p-4 sm:p-5", className)}>
    {(title || action) && (
      <header className="mb-3 flex items-center justify-between gap-3">
        {title && <h2 className="text-sm font-semibold tracking-wide text-muted">{title}</h2>}
        {action}
      </header>
    )}
    {children}
  </section>
);

export const Stat = ({ label, value, tone }: { label: string; value: ReactNode; tone?: "ok" | "bad" }) => (
  <div className="flex items-baseline justify-between gap-3 border-b border-line/60 py-2 last:border-0">
    <dt className="text-sm text-muted">{label}</dt>
    <dd className={clsx("num text-right font-semibold", tone === "ok" && "text-ok", tone === "bad" && "text-bad")}>{value}</dd>
  </div>
);

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "ghost" | "danger" };
export const Btn = ({ kind = "ghost", className, ...p }: BtnProps) => (
  <button
    {...p}
    className={clsx(
      "inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-[15px] font-semibold transition-colors disabled:opacity-50",
      kind === "primary" && "bg-accent text-on-accent hover:brightness-110",
      kind === "ghost" && "border border-line bg-raised text-text hover:border-muted",
      kind === "danger" && "border border-bad/60 text-bad hover:bg-bad/10",
      className,
    )}
  />
);

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-xl border border-line bg-raised p-1">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          aria-pressed={o.v === value}
          onClick={() => onChange(o.v)}
          className={clsx("min-h-10 rounded-lg px-3 text-sm font-semibold transition-colors",
            o.v === value ? "bg-accent text-on-accent" : "text-muted hover:text-text")}
        >{o.label}</button>
      ))}
    </div>
  );
}

export const Note = ({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "bad" | "ok" }) => (
  <p className={clsx("text-sm", tone === "muted" && "text-muted", tone === "bad" && "text-bad", tone === "ok" && "text-ok")}>{children}</p>
);
