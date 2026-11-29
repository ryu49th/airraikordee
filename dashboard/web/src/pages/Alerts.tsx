import * as L from "../lib/logic.js";
import type { DeviceData } from "../lib/types";
import { AlertItem } from "../ui/AlertItem";
import { Card, Note } from "../ui/kit";

export function Alerts({ d }: { d: DeviceData }) {
  const items = L.alertList(d.alerts) as any[];
  return (
    <Card title="ประวัติแจ้งเตือน" className="max-w-3xl">
      {items.length ? <ul className="grid gap-2">{items.map((a) => <AlertItem key={a.key} a={a} />)}</ul> : <Note>ยังไม่มีแจ้งเตือน</Note>}
    </Card>
  );
}
