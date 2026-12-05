
import type { Database } from "firebase/database";
import { get, limitToLast, onValue, orderByKey, push, query, ref, set, update } from "firebase/database";
import {
  Backend, BackendError, Device, FanMode, House, HistoryPoint, Member, Person, Range, Reading, Unsub, AlertRow,
} from "./backend";
import { FULL_MESSAGE, isFull } from "./members";
import { causeLabel, normalizeClaimCode, pmShown, alertList, feedbackRecord, uiCmdRecord } from "./logic.js";

type J = Record<string, any> | null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const val = async (db: Database, path: string): Promise<J> => (await get(ref(db, path))).val();

function fanModeOf(cfg: J, state: J): FanMode {
  if (cfg?.fan_mode !== "manual") return "auto";
  const p = num(cfg.manual_fan_pct);
  if (p == null) return "auto";                 // protocol.md: manual without a percentage means auto
  return p >= 70 ? "strong" : "quiet";          // other manual values (set on Lee's dashboard) show as the nearest of the two
}

export class FirebaseBackend implements Backend {
  readonly mock = false;
  lineLinkCode?: () => Promise<string>;
  constructor(private db: Database, private uid: string, private profile: { name: string; color: number }, readonly multi = true, readonly signOut?: () => Promise<void>) {}

  private actEntry(text: string) { return { ts: Math.floor(Date.now() / 1000), uid: this.uid, name: this.profile.name, text }; }

  me(): Person { return { id: this.uid, name: this.profile.name, color: this.profile.color }; }

  async houses() {
    const mine = (await val(this.db, `users/${this.uid}/devices`)) ?? {};
    return Object.keys(mine).map((id) => ({ id }));
  }

  async deviceExists(id: string): Promise<boolean> {
    const path = `devices/${id}`;
    try {
      const current = await Promise.all([
        val(this.db, `${path}/meta`),
        val(this.db, `${path}/telemetry/node1/latest`),
      ]);
      // Older devices may only have data outside the live branches.
      return current.some((branch) => branch !== null) || await val(this.db, path) !== null;
    } catch (error) {
      if (error instanceof Error && error.message.toLowerCase().includes("permission_denied")) return false;
      throw error;
    }
  }

  async claimDevice(code: string, room: string): Promise<House> {
    const key = normalizeClaimCode(code);
    if (!key) throw new BackendError("bad_code", "รหัสไม่ถูกต้อง");
    const claim = await val(this.db, `claims/${key}`);
    if (!claim) throw new BackendError("bad_code", "ไม่พบรหัสนี้");
    if (claim.used) throw new BackendError("code_used", "รหัสนี้ถูกใช้ลงทะเบียนแล้ว");
    const id = claim.deviceId as string;
    if (!this.multi) {
      // the rules accept the link only while the code is unused, then the used flag only once the link exists
      await set(ref(this.db, `users/${this.uid}/devices/${id}`), { code: key });
      await set(ref(this.db, `claims/${key}/used`), true);
      return this.read(id);
    }
    const me = this.me();
    await update(ref(this.db), {
      [`users/${this.uid}/devices/${id}`]: { code: key },
      [`claims/${key}/used`]: true,
      [`devices/${id}/members/${this.uid}`]: { role: "owner", name: me.name, color: me.color, joinedTs: Math.floor(Date.now() / 1000) },
      [`devices/${id}/meta`]: { name: "บ้านของเรา", room: room.trim().slice(0, 30) },
      [`devices/${id}/activity/${push(ref(this.db, `devices/${id}/activity`)).key}`]: this.actEntry("ลงทะเบียนเครื่อง"),
    });
    return this.read(id);
  }

  async joinHouse(inviteCode: string): Promise<House> {
    if (!this.multi) throw new BackendError("denied", "ยังเชิญคนในบ้านไม่ได้");
    const code = inviteCode.trim().toUpperCase();
    const inv = await val(this.db, `invites/${code}`);
    if (!inv) throw new BackendError("bad_code", "ไม่พบรหัสเชิญนี้");
    if (num(inv.expiresTs)! < Date.now() / 1000) throw new BackendError("bad_code", "รหัสเชิญหมดอายุแล้ว");
    // client-side check for a clear message; the database rules enforce the same cap (not security by itself)
    const members = (await val(this.db, `devices/${inv.deviceId}/members`)) ?? {};
    if (!members[this.uid] && isFull(Object.keys(members).length)) throw new BackendError("house_full", FULL_MESSAGE);
    const me = this.me();
    await update(ref(this.db), {
      [`users/${this.uid}/devices/${inv.deviceId}`]: { code: "invite:" + code },
      [`devices/${inv.deviceId}/members/${this.uid}`]: { role: "member", name: me.name, color: me.color, joinedTs: Math.floor(Date.now() / 1000) },
      [`devices/${inv.deviceId}/activity/${push(ref(this.db, `devices/${inv.deviceId}/activity`)).key}`]: this.actEntry("เข้าร่วมบ้าน"),
    });
    return this.read(inv.deviceId);
  }

  private async read(id: string): Promise<House> {
    const [meta, members] = await Promise.all([val(this.db, `devices/${id}/meta`), val(this.db, `devices/${id}/members`)]);
    return this.assemble(id, { meta, members });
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
      fanMode: fanModeOf(cfg, st), fanPct: num(n1?.fan_pct),
      nightEnabled: cfg?.night_enabled !== false, nightStart: cfg?.night_start ?? "22:00", nightEnd: cfg?.night_end ?? "06:00",
      nightFanMax: num(cfg?.night_fan_max_pct) ?? 35, pmAlert: num(cfg?.pm_alert) ?? 35,
      filterPct: filterHours == null ? null : Math.max(0, Math.round(100 - (filterHours / 2000) * 100)),   // 2,000 h is a placeholder life, to confirm with Lee
      filterClogging: ratio != null && ratio < 0.7, fault: null,
      node: { ramPct: num(health?.ram_pct), diskPct: num(health?.disk_pct) },
      cause: cause ? { key: cause.cause, label: causeLabel(cause.cause), ts: num(cause.ts) ?? 0 } : null,
      charger: n2 ? { mode: String(n2.mode ?? "–"), batteryPct: num(n2.est_percent), fault: n2.fault ?? null } : null,
    };
    if (!this.multi) d = { ...d, members: { [this.uid]: { role: "owner", name: this.profile.name, color: this.profile.color, joinedTs: 0 } }, activity: {}, invite: null };
    const members: Member[] = Object.entries<any>(d.members ?? {}).map(([pid, m]) => ({ personId: pid, role: m.role, joinedTs: num(m.joinedTs) ?? 0, online: false }));
    const people: Record<string, Person> = Object.fromEntries(Object.entries<any>(d.members ?? {}).map(([pid, m]) => [pid, { id: pid, name: m.name ?? "?", color: num(m.color) ?? 200 }]));
    const activity = Object.entries<any>(d.activity ?? {}).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, 30)
      .map(([aid, a]) => ({ id: aid, ts: num(a.ts) ?? 0, personId: a.uid, text: a.text, name: a.name }));
    const iv = d.invite && num(d.invite.expiresTs) && d.invite.expiresTs > now ? { code: String(d.invite.code), expiresTs: d.invite.expiresTs } : null;
    return { id, name: d.meta?.name ?? "บ้านของเรา", device, reading, members, people, activity, invite: iv };
  }

  watchHouse(id: string, cb: (h: House) => void, onError?: (e: BackendError) => void): Unsub {
    const tree: Record<string, any> = {};
    const branches: [string, () => ReturnType<typeof ref> | ReturnType<typeof query>][] = [
      ["telemetry/node1/latest", () => ref(this.db, `devices/${id}/telemetry/node1/latest`)],
      ["telemetry/node2/latest", () => ref(this.db, `devices/${id}/telemetry/node2/latest`)],
      ["env/latest", () => ref(this.db, `devices/${id}/env/latest`)],
      ["state", () => ref(this.db, `devices/${id}/state`)],
      ["health", () => ref(this.db, `devices/${id}/health`)],
      ["config", () => ref(this.db, `devices/${id}/config`)],
      ["cause/latest", () => ref(this.db, `devices/${id}/cause/latest`)],
      ["meta", () => ref(this.db, `devices/${id}/meta`)],
      ["members", () => ref(this.db, `devices/${id}/members`)],
      ["invite", () => ref(this.db, `devices/${id}/invite`)],
      ["activity", () => query(ref(this.db, `devices/${id}/activity`), orderByKey(), limitToLast(30))],
    ];
    if (!this.multi) branches.splice(branches.findIndex(([p]) => p === "meta"));
    let ready = 0, failed = false;
    const seen = new Set<string>();
    const put = (path: string, v: unknown) => {
      let n = tree; const ks = path.split("/");
      for (const k of ks.slice(0, -1)) n = n[k] ??= {};
      n[ks[ks.length - 1]] = v;
    };
    const subs = branches.map(([path, mk]) => onValue(mk() as any, (s) => {
      put(path, s.val()); if (!seen.has(path)) { seen.add(path); ready++; }
      if (ready === branches.length && !failed) cb(this.assemble(id, structuredClone(tree)));
    }, () => {
      // permission denied = no longer a member (or the unit was removed): tell the app once
      if (!failed) { failed = true; onError?.(new BackendError("denied", "ไม่ได้อยู่ในบ้านนี้แล้ว")); }
    }));
    return () => subs.forEach((u) => u());
  }

  async history(id: string, range: Range): Promise<HistoryPoint[]> {
    const series = range === "7d" ? "node1_m15" : "node1";
    const n = { "1h": 60, "24h": 1440, "7d": 672 }[range];
    const snap = await get(query(ref(this.db, `devices/${id}/history/${series}`), orderByKey(), limitToLast(n)));
    const rows = (snap.val() ?? {}) as Record<string, any>;
    // the gateway does not write the 15-minute series yet
    const used = range === "7d" && !Object.keys(rows).length ? ((await get(query(ref(this.db, `devices/${id}/history/node1`), orderByKey(), limitToLast(10080)))).val() ?? {}) as Record<string, any> : rows;
    return Object.keys(used).map(Number).sort((a, b) => a - b)
      .map((t) => ({ ts: t, pm25: num(used[t].pm25_corrected) ?? num(used[t].pm25), tempC: num(used[t].temp_c), rh: num(used[t].rh), fanPct: num(used[t].fan_pct) }));
  }

  async alerts(id: string): Promise<AlertRow[]> {
    const o = (await val(this.db, `devices/${id}/alerts`)) ?? {};
    return (alertList(o) as any[]).slice(0, 50).map((a) => ({
      id: a.key, ts: num(a.ts) ?? num(a.since) ?? 0, level: a.level === "crit" ? "bad" : a.level === "info" ? "info" : "warn", title: a.title ?? "แจ้งเตือน", text: a.text ?? "",
    }));
  }

  private write(id: string, paths: Record<string, unknown>, text: string | null) {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(paths)) o[`devices/${id}/${k}`] = v;
    if (text && this.multi) {
      const key = push(ref(this.db, `devices/${id}/activity`)).key;
      o[`devices/${id}/activity/${key}`] = this.actEntry(text);
    }
    return update(ref(this.db), o);
  }
  private cfgPaths(v: Record<string, unknown>) {
    return Object.fromEntries(Object.entries({ ...v, updated_ts: Math.floor(Date.now() / 1000), updated_by: this.uid }).map(([k, x]) => ["config/" + k, x]));
  }

  async setFan(id: string, mode: FanMode) {
    const v = mode === "auto" ? { fan_mode: "auto", manual_fan_pct: null } : { fan_mode: "manual", manual_fan_pct: mode === "quiet" ? 20 : 100 };
    await this.write(id, this.cfgPaths(v), `ปรับพัดลมเป็นโหมด${{ auto: "อัตโนมัติ", quiet: "เงียบ", strong: "แรง" }[mode]}`);
  }
  async setNight(id: string, v: { enabled?: boolean; start?: string; end?: string; fanMax?: number }) {
    const o: Record<string, unknown> = {};
    if (v.enabled !== undefined) o.night_enabled = v.enabled;
    if (v.start) o.night_start = v.start;
    if (v.end) o.night_end = v.end;
    if (v.fanMax !== undefined) o.night_fan_max_pct = v.fanMax;
    await this.write(id, this.cfgPaths(o), "ตั้งโหมดกลางคืน");
  }
  async setPmAlert(id: string, v: number) { await this.write(id, this.cfgPaths({ pm_alert: v }), `ตั้งแจ้งเตือนฝุ่นที่ ${v}`); }
  async rename(id: string, v: { house?: string; room?: string }) {
    const o: Record<string, string> = {};
    if (v.house) o["meta/name"] = v.house.trim().slice(0, 30);
    if (v.room) o["meta/room"] = v.room.trim().slice(0, 30);
    await this.write(id, o, "เปลี่ยนชื่อ");
  }
  async causeFeedback(id: string, causeTs: number, correct: boolean) {
    if (correct) return;
    await push(ref(this.db, `devices/${id}/feedback`), feedbackRecord({ ts: causeTs }, false));
  }
  async resetFilter(id: string) {
    // the real reset is a unit command: it zeroes filter_hours and records a new fan-speed baseline
    const key = push(ref(this.db, `devices/${id}/ui_cmd`)).key;
    await this.write(id, { [`ui_cmd/${key}`]: uiCmdRecord("reset_filter", this.uid, Math.floor(Date.now() / 1000)) }, "เปลี่ยนไส้กรองใหม่");
  }

  async createInvite(id: string) {
    const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = Array.from(bytes, (b) => chars[b % 32]).join("");
    if (isFull(Object.keys((await val(this.db, `devices/${id}/members`)) ?? {}).length)) throw new BackendError("house_full", FULL_MESSAGE);
    const expiresTs = Math.floor(Date.now() / 1000) + 86400;
    // the code is stored twice on purpose: invites/(code) lets the joiner look it up without listing, devices/(id)/invite shows it to members
    await update(ref(this.db), { [`invites/${code}`]: { deviceId: id, expiresTs, by: this.uid }, [`devices/${id}/invite`]: { code, expiresTs } });
    return { code, expiresTs };
  }
  private async requireOwner(id: string) {
    const m = (await val(this.db, `devices/${id}/members`)) ?? {};
    if (m[this.uid]?.role !== "owner") throw new BackendError("denied", "เฉพาะเจ้าของทำได้");
    return m as Record<string, any>;
  }
  async removeMember(id: string, pid: string) {
    const m = await this.requireOwner(id);
    if (pid === this.uid) throw new BackendError("denied", "เจ้าของลบตัวเองไม่ได้");
    const akey = push(ref(this.db, `devices/${id}/activity`)).key;
    await update(ref(this.db), { [`devices/${id}/members/${pid}`]: null, [`users/${pid}/devices/${id}`]: null,
      [`devices/${id}/activity/${akey}`]: this.actEntry(`เชิญ${m[pid]?.name ?? "สมาชิก"}ออกจากบ้าน`) });   // needs a rule that lets an owner clear a member's link
  }
  async leaveHouse(id: string) {
    const m = (await val(this.db, `devices/${id}/members`)) ?? {};
    const others = Object.keys(m).filter((k) => k !== this.uid);
    if (m[this.uid]?.role === "owner" && others.length > 0) throw new BackendError("denied", "โอนความเป็นเจ้าของก่อนออก");
    const akey = push(ref(this.db, `devices/${id}/activity`)).key;
    await update(ref(this.db), { [`devices/${id}/members/${this.uid}`]: null, [`users/${this.uid}/devices/${id}`]: null,
      [`devices/${id}/activity/${akey}`]: this.actEntry("ออกจากบ้าน") });
    // last owner leaving would also have to release claims/(code)/used for resale; that is an admin action and not done here
  }
  async transferOwner(id: string, pid: string) {
    const m = await this.requireOwner(id);
    if (!m[pid]) throw new BackendError("not_found", "ไม่พบสมาชิก");
    await this.write(id, { [`members/${this.uid}/role`]: "member", [`members/${pid}/role`]: "owner" }, `โอนความเป็นเจ้าของให้${m[pid]?.name ?? "สมาชิก"}`);
  }
}
