import clsx from "clsx";
import { AlertTriangle, Info, OctagonAlert } from "lucide-react";
import * as L from "../lib/logic.js";

const ICON: Record<string, typeof Info> = { info: Info, warn: AlertTriangle, critical: OctagonAlert, error: OctagonAlert };
export function AlertItem({ a }: { a: any }) {
  const level = a.level || "warn";
  const Icon = ICON[level] || AlertTriangle;
  const when = a.ts || a.since;
  const tone = level === "info" ? "text-info" : level === "warn" ? "text-warn" : "text-bad";
  return (
    <li className="flex gap-3 rounded-xl border border-line bg-raised p-3">
      <Icon className={clsx("mt-0.5 h-5 w-5 shrink-0", tone)} aria-hidden />
      <div className="min-w-0 text-sm">
        <div className="font-semibold">{a.title || (L.ALERT_TITLES as any)[a.type] || a.type || "แจ้งเตือน"}
          {L.isNum(when) && <span className="ml-2 font-normal text-muted">{new Date(when * 1000).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}</span>}
        </div>
        {a.text && <div>{a.text}</div>}
        {Array.isArray(a.sent_to) && a.sent_to.length > 0 && <div className="text-muted">ส่งไปที่ {a.sent_to.join(", ")}</div>}
      </div>
    </li>
  );
}
