import clsx from "clsx";
import * as L from "../lib/logic.js";
import { useNow } from "../lib/hooks";
import type { DeviceData } from "../lib/types";
import { Card, Stat } from "../ui/kit";

const online = (f?: boolean) => (f === true ? <span className="text-ok">● ออนไลน์</span> : f === false ? <span className="text-bad">● ออฟไลน์</span> : "–");

export function Health({ d }: { d: DeviceData }) {
  const now = useNow();
  const h = d.health ?? {};
  const reset = d.config?.filter_reset_ts;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title="อุปกรณ์">
        <dl>
          <Stat label="Node 1 เครื่องฟอก" value={online(h.node1_online)} />
          <Stat label="Node 2 ที่ชาร์จ" value={online(h.node2_online)} />
          <Stat label="Jetson CPU" value={L.fmt(h.cpu_temp_c, 0, "°C")} />
          <Stat label="รออัปโหลด" value={L.isNum(h.pending_rows) ? h.pending_rows + " แถว" : "–"} />
          <Stat label="อัปโหลดล่าสุด" value={L.ageText(h.last_upload_ts, now)} />
        </dl>
      </Card>
      <Card title="อายุชิ้นส่วน">
        <dl className={clsx()}>
          <Stat label="ไส้กรองใช้ไป" value={L.fmt(h.filter_hours, 0, "ชั่วโมง")} />
          <Stat label="เซนเซอร์ฝุ่นใช้ไป" value={L.fmt(h.pms_hours, 0, "ชั่วโมง")} />
          <Stat label="เปลี่ยนไส้กรองล่าสุด" value={L.isNum(reset) ? new Date(reset * 1000).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium" }) : "–"} />
        </dl>
      </Card>
    </div>
  );
}
