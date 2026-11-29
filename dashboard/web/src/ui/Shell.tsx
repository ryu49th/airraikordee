import clsx from "clsx";
import { Activity, Bell, BatteryCharging, ChartLine, Cpu, Gauge, Settings } from "lucide-react";
import type { ReactNode } from "react";

export const TABS = [
  { id: "overview", label: "ภาพรวม", Icon: Gauge },
  { id: "history", label: "ประวัติ", Icon: ChartLine },
  { id: "charge", label: "ที่ชาร์จ", Icon: BatteryCharging },
  { id: "alerts", label: "แจ้งเตือน", Icon: Bell },
  { id: "health", label: "สถานะระบบ", Icon: Cpu },
  { id: "settings", label: "ตั้งค่า", Icon: Settings },
] as const;
export type TabId = (typeof TABS)[number]["id"];

const Link = ({ id, on, children, className }: { id: TabId; on: boolean; children: ReactNode; className: string }) => (
  <a href={`#${id}`} aria-current={on ? "page" : undefined} className={className}>{children}</a>
);

export function Shell({ tab, demo, online, devices, device, onDevice, children }: {
  tab: TabId; demo: boolean; online: boolean | null; devices: string[]; device: string | null;
  onDevice: (id: string) => void; children: ReactNode;
}) {
  const conn = online === null ? null : (
    <a href="#health" className="flex min-h-11 items-center gap-2 rounded-full px-3 text-sm text-muted hover:text-text">
      <span className={clsx("h-2.5 w-2.5 rounded-full", online ? "bg-ok" : "bg-bad")} />{online ? "ออนไลน์" : "ออฟไลน์"}
    </a>
  );
  const picker = devices.length > 1 && (
    <select aria-label="เลือกเครื่อง" value={device ?? ""} onChange={(e) => onDevice(e.target.value)}
      className="min-h-11 rounded-xl border border-line bg-raised px-3 text-sm">
      {devices.map((d) => <option key={d}>{d}</option>)}
    </select>
  );
  const brand = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
      <Activity className="h-5 w-5 text-accent" aria-hidden />AirRaiKorDee
      {demo && <span className="whitespace-nowrap rounded-full bg-warn/20 px-2 py-0.5 text-xs font-semibold text-warn">โหมดตัวอย่าง</span>}
    </div>
  );
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      {/* desktop: side navigation */}
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-line bg-surface p-4 lg:flex">
        {brand}
        <nav aria-label="เมนูหลัก" className="flex flex-col gap-1">
          {TABS.map(({ id, label, Icon }) => (
            <Link key={id} id={id} on={tab === id}
              className={clsx("flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-semibold",
                tab === id ? "bg-accent text-on-accent" : "text-muted hover:bg-raised hover:text-text")}>
              <Icon className="h-5 w-5" aria-hidden />{label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-2">{picker}{conn}</div>
      </aside>

      <div className="min-w-0">
        {/* phone and tablet: top bar */}
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-surface/95 px-4 py-1.5 backdrop-blur lg:hidden">
          {brand}<div className="flex items-center gap-1">{picker}{conn}</div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] px-4 py-4 pb-24 sm:px-6 lg:px-8 lg:py-8 lg:pb-8">{children}</main>
      </div>

      {/* phone: bottom navigation */}
      <nav aria-label="เมนูหลัก" className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-6 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        {TABS.map(({ id, label, Icon }) => (
          <Link key={id} id={id} on={tab === id}
            className={clsx("flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold",
              tab === id ? "text-accent" : "text-muted")}>
            <Icon className="h-5 w-5" aria-hidden />
            <span className="max-w-full truncate px-0.5">{label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
