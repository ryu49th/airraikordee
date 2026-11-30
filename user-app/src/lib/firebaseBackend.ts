
import type { Database } from "firebase/database";
import { get, limitToLast, onValue, orderByKey, push, query, ref, set, update } from "firebase/database";
import {
  Backend, BackendError, Device, FanMode, House, HistoryPoint, Member, Person, Range, Reading, Unsub, AlertRow,
} from "./backend";
import { causeLabel, normalizeClaimCode, pmShown, alertList } from "./logic.js";

type J = Record<string, any> | null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const val = async (db: Database, path: string): Promise<J> => (await get(ref(db, path))).val();

function fanModeOf(cfg: J, state: J): FanMode {
  if (cfg?.fan_mode !== "manual") return "auto";
  const p = num(cfg.manual_fan_pct) ?? num(state?.fan_pct) ?? 50;
  return p >= 70 ? "strong" : "quiet";
}

export class FirebaseBackend implements Backend {
  readonly mock = false;
  constructor(private db: Database, private uid: string, private profile: { name: string; color: number }) {}

  me(): Person { return { id: this.uid, name: this.profile.name, color: this.profile.color }; }

  async houses() {
    const mine = (await val(this.db, `users/${this.uid}/devices`)) ?? {};
    return Object.keys(mine).map((id) => ({ id, name: id }));
  }

  async claimDevice(code: string, room: string): Promise<House> {
    const key = normalizeClaimCode(code);
    if (!key) throw new BackendError("bad_code", "รหัสไม่ถูกต้อง");
    const claim = await val(this.db, `claims/${key}`);
    if (!claim) throw new BackendError("bad_code", "ไม่พบรหัสนี้");
    if (claim.used) throw new BackendError("code_used", "รหัสนี้ถูกใช้ลงทะเบียนแล้ว");
    const id = claim.deviceId as string;
    // protocol.md claim order: the user's device link first (rule checks used is still false), then used = true.
    await set(ref(this.db, `users/${this.uid}/devices/${id}`), { code: key });
    await set(ref(this.db, `claims/${key}/used`), true);
    const me = this.me();
    await update(ref(this.db, `devices/${id}`), {
      [`members/${this.uid}`]: { role: "owner", name: me.name, color: me.color, joinedTs: Math.floor(Date.now() / 1000) },
      "meta": { name: "บ้านของเรา", room: room.trim().slice(0, 30) },
    });
    return this.read(id);
  }

  async joinHouse(inviteCode: string): Promise<House> {
    const code = inviteCode.trim().toUpperCase();
    const inv = await val(this.db, `invites/${code}`);
    if (!inv) throw new BackendError("bad_code", "ไม่พบรหัสเชิญนี้");
    if (num(inv.expiresTs)! < Date.now() / 1000) throw new BackendError("bad_code", "รหัสเชิญหมดอายุแล้ว");
    const me = this.me();
    await set(ref(this.db, `users/${this.uid}/devices/${inv.deviceId}`), { code: "invite:" + code });
    await set(ref(this.db, `devices/${inv.deviceId}/members/${this.uid}`), { role: "member", name: me.name, color: me.color, joinedTs: Math.floor(Date.now() / 1000) });
    return this.read(inv.deviceId);
  }

  private async read(id: string): Promise<House> {
    const d = (await val(this.db, `devices/${id}`)) ?? {};
    return this.assemble(id, d);
  }

  private assemble(id: string, d: Record<string, any>): House {
    const n1 = d.telemetry?.node1?.latest ?? null, n2 = d.telemetry?.node2?.latest ?? null;
    const env = d.env?.latest ?? null, cfg: J = d.config ?? null, health: J = d.health ?? null, st: J = d.state ?? null;
    const last = num(n1?.ts) ?? 0;
    const reading: Reading = { ts: last, pm25: pmShown(n1), outdoorPm25: null, tempC: num(env?.temp_c), rh: num(env?.rh) };
    const now = Math.floor(Date.now() / 1000) + 0;
    const online = health?.node1_online !== false && now - last < 90;
    const ratio = num(health?.fan_rpm_ratio);
    const filterHours = num(health?.filter_hours);
    const cause = d.cause?.latest ?? null;
    const device: Device = {
      id, room: d.meta?.room ?? "ห้องนั่งเล่น", online, lastSeenTs: last,
      fanMode: fanModeOf(cfg, st), fanPct: num(n1?.fan_pct) ?? 0,
      nightEnabled: cfg?.night_enabled !== false, nightStart: cfg?.night_start ?? "22:00", nightEnd: cfg?.night_end ?? "06:00",
      nightFanMax: num(cfg?.night_fan_max_pct) ?? 40, pmAlert: num(cfg?.pm_alert) ?? 35,
      filterPct: filterHours == null ? 100 : Math.max(0, Math.round(100 - (filterHours / 2000) * 100)),   // 2,000 h is a placeholder life, to confirm with Lee
      filterClogging: ratio != null && ratio < 0.7, fault: null,
      node: { ramPct: num(health?.ram_pct) ?? 0, diskPct: num(health?.disk_pct) ?? 0, uptimeH: 0, rssi: -60 },
      cause: cause ? { key: cause.cause, label: causeLabel(cause.cause), confirmed: null } : null,
      charger: n2 ? { mode: String(n2.mode ?? "–"), batteryPct: num(n2.est_percent) ?? 0, fault: n2.fault ?? null } : null,
    };
    const members: Member[] = Object.entries<any>(d.members ?? {}).map(([pid, m]) => ({ personId: pid, role: m.role, joinedTs: num(m.joinedTs) ?? 0, online: false }));
    const people: Record<string, Person> = Object.fromEntries(Object.entries<any>(d.members ?? {}).map(([pid, m]) => [pid, { id: pid, name: m.name ?? "?", color: num(m.color) ?? 200 }]));
    const activity = Object.entries<any>(d.activity ?? {}).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, 30)
      .map(([aid, a]) => ({ id: aid, ts: num(a.ts) ?? 0, personId: a.uid, text: a.text }));
    return { id, name: d.meta?.name ?? "บ้านของเรา", device, reading, members, people, activity, invite: null };
  }

  watchHouse(id: string, cb: (h: House) => void): Unsub {
    // one listener on the unit; the DB sends only changed children, the SDK keeps the cache.
    return onValue(ref(this.db, `devices/${id}`), (s) => cb(this.assemble(id, s.val() ?? {})));
  }

  async history(id: string, range: Range): Promise<HistoryPoint[]> {
    const series = range === "7d" ? "node1_m15" : "node1";
    const n = { "1h": 60, "24h": 1440, "7d": 672 }[range];
    const snap = await get(query(ref(this.db, `devices/${id}/history/${series}`), orderByKey(), limitToLast(n)));
    const rows = (snap.val() ?? {}) as Record<string, any>;
    return Object.keys(rows).map(Number).sort((a, b) => a - b)
      .map((t) => ({ ts: t, pm25: num(rows[t].pm25_corrected) ?? num(rows[t].pm25), tempC: num(rows[t].temp_c), rh: num(rows[t].rh), fanPct: num(rows[t].fan_pct) }));
  }

  async alerts(id: string): Promise<AlertRow[]> {
    const o = (await val(this.db, `devices/${id}/alerts`)) ?? {};
    return (alertList(o) as any[]).slice(0, 50).map((a) => ({
      id: a.key, ts: num(a.ts) ?? num(a.since) ?? 0, level: a.level === "crit" ? "bad" : a.level === "info" ? "info" : "warn", title: a.title ?? "แจ้งเตือน", text: a.text ?? "",
    }));
  }

  private async act(id: string, text: string | null) {
    if (text) await push(ref(this.db, `devices/${id}/activity`), { ts: Math.floor(Date.now() / 1000), uid: this.uid, text });
  }
  private cfg(id: string, v: Record<string, unknown>) { return update(ref(this.db, `devices/${id}/config`), v); }

  async setFan(id: string, mode: FanMode) {
    await this.cfg(id, mode === "auto" ? { fan_mode: "auto", manual_fan_pct: null } : { fan_mode: "manual", manual_fan_pct: mode === "quiet" ? 20 : 100 });
    await this.act(id, `ปรับพัดลมเป็น ${{ auto: "อัตโนมัติ", quiet: "เงียบ", strong: "แรง" }[mode]}`);
  }
  async setNight(id: string, v: { enabled?: boolean; start?: string; end?: string; fanMax?: number }) {
    const o: Record<string, unknown> = {};
    if (v.enabled !== undefined) o.night_enabled = v.enabled;
    if (v.start) o.night_start = v.start;
    if (v.end) o.night_end = v.end;
    if (v.fanMax !== undefined) o.night_fan_max_pct = v.fanMax;
    await this.cfg(id, o); await this.act(id, "ตั้งโหมดกลางคืน");
  }
  async setPmAlert(id: string, v: number) { await this.cfg(id, { pm_alert: v }); await this.act(id, `ตั้งแจ้งเตือนฝุ่นที่ ${v}`); }
  async rename(id: string, v: { house?: string; room?: string }) {
    const o: Record<string, string> = {};
    if (v.house) o["meta/name"] = v.house.trim().slice(0, 30);
    if (v.room) o["meta/room"] = v.room.trim().slice(0, 30);
    await update(ref(this.db, `devices/${id}`), o); await this.act(id, "เปลี่ยนชื่อ");
  }
  async causeFeedback(id: string, correct: boolean) {
    if (!correct) await push(ref(this.db, `devices/${id}/feedback`), { ts: Math.floor(Date.now() / 1000), by: this.uid, correct: false });
  }
  async resetFilter(id: string) { await this.cfg(id, { filter_reset_ts: Math.floor(Date.now() / 1000) }); await this.act(id, "เปลี่ยนไส้กรองใหม่"); }

  async createInvite(id: string) {
    const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = Array.from(bytes, (b) => chars[b % 32]).join("");
    const expiresTs = Math.floor(Date.now() / 1000) + 600;
    await set(ref(this.db, `invites/${code}`), { deviceId: id, expiresTs, by: this.uid });
    return { code, expiresTs };
  }
  async removeMember(id: string, pid: string) {
    await set(ref(this.db, `devices/${id}/members/${pid}`), null);
    await set(ref(this.db, `users/${pid}/devices/${id}`), null);   // needs a rule that lets an owner clear a member's link
    await this.act(id, "เชิญสมาชิกออกจากบ้าน");
  }
  async leaveHouse(id: string) {
    await set(ref(this.db, `devices/${id}/members/${this.uid}`), null);
    await set(ref(this.db, `users/${this.uid}/devices/${id}`), null);
  }
  async transferOwner(id: string, pid: string) {
    await update(ref(this.db, `devices/${id}/members`), { [`${this.uid}/role`]: "member", [`${pid}/role`]: "owner" });
    await this.act(id, "โอนความเป็นเจ้าของ");
  }
}
