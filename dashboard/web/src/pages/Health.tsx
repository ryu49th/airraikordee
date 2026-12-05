import * as L from "../lib/logic.js";
import { useNow } from "../lib/hooks";
import type { DeviceData } from "../lib/types";
import { Card, Stat } from "../ui/kit";

const tone = (s: string) => (s === "ok" ? "ok" : s === "bad" ? "bad" : undefined);

export function Health({ d }: { d: DeviceData }) {
  const now = useNow();
  const h = d.health ?? {};
  const reset = d.config?.filter_reset_ts;
  const filter = L.filterState(h.fan_rpm_ratio) as { text: string; state: string };
  const full = L.isNum(h.disk_pct) && h.disk_pct >= L.DISK_WARN_PCT;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title="อุปกรณ์">
        <dl>
          <Stat label="Node 1 พัดลมฟอกอากาศ" value={L.onlineText(h.node1_online, h.node1_last_seen, now)} tone={h.node1_online === false ? "bad" : h.node1_online ? "ok" : undefined} />
          <Stat label="Node 2 ที่ชาร์จ" value={L.onlineText(h.node2_online, h.node2_last_seen, now)} tone={h.node2_online === false ? "bad" : h.node2_online ? "ok" : undefined} />
          <Stat label="Jetson CPU" value={L.fmt(h.cpu_temp_c, 0, "°C")} />
          <Stat label="RAM" value={L.isNum(h.ram_pct) ? h.ram_pct + "%" : "–"} />
          <Stat label="ดิสก์" value={L.isNum(h.disk_pct) ? h.disk_pct + "%" + (full ? " · ใกล้เต็ม" : "") : "–"} tone={full ? "bad" : undefined} />
          <Stat label="รออัปโหลด" value={L.isNum(h.pending_rows) ? h.pending_rows + " แถว" : "–"} />
          <Stat label="อัปโหลดล่าสุด" value={L.ageText(h.last_upload_ts, now)} />
        </dl>
      </Card>
      <Card title="อายุชิ้นส่วน">
        <dl>
          <Stat label="สถานะไส้กรอง" value={filter.text} tone={tone(filter.state)} />
          <Stat label="ไส้กรองใช้ไป" value={L.fmt(h.filter_hours, 0, "ชั่วโมง")} />
          <Stat label="เซนเซอร์ฝุ่นใช้ไป" value={L.fmt(h.pms_hours, 0, "ชั่วโมง")} />
          <Stat label="เปลี่ยนไส้กรองล่าสุด" value={L.isNum(reset) ? new Date(reset * 1000).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium" }) : "–"} />
        </dl>
      </Card>
    </div>
  );
}
