
import type { Database } from "firebase/database";
import { get, limitToLast, onValue, orderByKey, push, query, ref, update } from "firebase/database";
import {
  Backend, BackendError, Device, FanMode, House, HistoryPoint, LeaveChoice, LeaveResult, Person, Range, Reading, Unsub, AlertRow,
} from "./backend";
import { deviceCallableError, type DeviceCallables } from "./deviceCallables";
import { FAN_TARGET_PCT } from "./fan";
import { readHouseMembers } from "./members";
import { outdoorPm25 } from "./outdoorPm25";
import { causeLabel, normalizeClaimCode, pmShown, alertList, feedbackRecord, uiCmdRecord } from "./logic.js";

type J = Record<string, any> | null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isPermissionDenied = (error: unknown) =>
  error instanceof Error && error.message.toLowerCase().includes("permission_denied");
const val = async (db: Database, path: string): Promise<J> => (await get(ref(db, path))).val();

function fanModeOf(cfg: J): FanMode {
  if (cfg?.fan_mode !== "manual") return "auto";
  const p = num(cfg.manual_fan_pct);
  if (p == null) return "auto";                 // protocol.md: manual without a percentage means auto
  return p >= 70 ? "strong" : "quiet";          // other manual values (set on Lee's dashboard) show as the nearest of the two
}

const householdUnavailable = () => new BackendError("denied", "ยังจัดการบ้านไม่ได้");

export class FirebaseBackend implements Backend {
  readonly mock = false;
  readonly householdEditing = false;
  lineLinkCode?: () => Promise<string>;
  constructor(
    private db: Database,
    private uid: string,
    private profile: { name: string; color: number; photo?: string },
    private callables: DeviceCallables,
    readonly signOut?: () => Promise<void>,
  ) {}

  me(): Person { return { id: this.uid, name: this.profile.name, color: this.profile.color, photo: this.profile.photo }; }

  async houses() {
    const mine = (await val(this.db, `users/${this.uid}/devices`)) ?? {};
    return Object.keys(mine).sort().map((id) => ({ id }));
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
      if (isPermissionDenied(error)) return false;
      throw error;
    }
  }

  async claimDevice(code: string, room: string): Promise<{ id: string; canName?: boolean }> {
    const key = normalizeClaimCode(code);
    if (!key) throw new BackendError("bad_code", "รหัสไม่ถูกต้อง");
    try {
      const { deviceId, canName } = await this.callables.claimDevice({ code: key, room: room.trim().slice(0, 30) });
      return canName === false ? { id: deviceId, canName } : { id: deviceId };
    } catch (error) {
      throw deviceCallableError(error);
    }
  }

  async nameDevice(_id: string, code: string, v: { house: string; room: string }): Promise<void> {
    const key = normalizeClaimCode(code);
    if (!key) throw new BackendError("bad_code", "รหัสไม่ถูกต้อง");
    try {
      await this.callables.claimDevice({ code: key, house: v.house.trim().slice(0, 30), room: v.room.trim().slice(0, 30) });
    } catch (error) {
      throw deviceCallableError(error);
    }
  }

  async joinHouse(): Promise<House> { throw householdUnavailable(); }

  private assemble(id: string, d: Record<string, any>): House {
    const n1 = d.telemetry?.node1?.latest ?? null, n2 = d.telemetry?.node2?.latest ?? null;
    const env = d.env?.latest ?? null, cfg: J = d.config ?? null, health: J = d.health ?? null;
    const last = num(n1?.ts) ?? 0;
    const reading: Reading = { ts: last, pm25: pmShown(n1), outdoorPm25: outdoorPm25.get(), tempC: num(env?.temp_c), rh: num(env?.rh) };
    const now = Math.floor(Date.now() / 1000) + 0;
    const online = health?.node1_online !== false && now - last < 90;
    const ratio = num(health?.fan_rpm_ratio);
    const filterHours = num(health?.filter_hours);
    const cause = d.cause?.latest ?? null;
    const device: Device = {
      id, room: d.meta?.room ?? d.linkedRoom ?? "ห้องนั่งเล่น", online, lastSeenTs: last,
      fanMode: fanModeOf(cfg), fanPct: num(n1?.fan_pct),
      nightEnabled: cfg?.night_enabled !== false, nightStart: cfg?.night_start ?? "22:00", nightEnd: cfg?.night_end ?? "06:00",
      nightToggle: health?.night_toggle === true,
      nightFanMax: num(cfg?.night_fan_max_pct) ?? 35, pmAlert: num(cfg?.pm_alert) ?? 35,
      filterPct: filterHours == null ? null : Math.max(0, Math.round(100 - (filterHours / 2000) * 100)),   // 2,000 h is a placeholder life, to confirm with Lee
      filterClogging: ratio != null && ratio < 0.7, fault: null,
      node: { ramPct: num(health?.ram_pct), diskPct: num(health?.disk_pct) },
      cause: cause ? { key: cause.cause, label: causeLabel(cause.cause), ts: num(cause.ts) ?? 0 } : null,
      charger: n2 ? { mode: String(n2.mode ?? "–"), batteryPct: num(n2.est_percent), fault: n2.fault ?? null } : null,
    };
    const { members, people } = readHouseMembers(this.me(), d.members, d.owner_uid);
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
      ["owner_uid", () => ref(this.db, `devices/${id}/owner_uid`)],
      ["linkedRoom", () => ref(this.db, `users/${this.uid}/devices/${id}/room`)],
      ["invite", () => ref(this.db, `devices/${id}/invite`)],
      ["activity", () => query(ref(this.db, `devices/${id}/activity`), orderByKey(), limitToLast(30))],
    ];
    let ready = 0, failed = false;
    let house: House | undefined;
    const stopOutdoor = outdoorPm25.subscribe((value) => {
      if (!house || failed || house.reading.outdoorPm25 === value) return;
      house = { ...house, reading: { ...house.reading, outdoorPm25: value } };
      cb(house);
    });
    const seen = new Set<string>();
    const put = (path: string, v: unknown) => {
      let n = tree; const ks = path.split("/");
      for (const k of ks.slice(0, -1)) n = n[k] ??= {};
      n[ks[ks.length - 1]] = v;
    };
    const subs = branches.map(([path, mk]) => onValue(mk() as any, (s) => {
      put(path, s.val()); if (!seen.has(path)) { seen.add(path); ready++; }
      if (ready === branches.length && !failed) {
        house = this.assemble(id, structuredClone(tree));
        cb(house);
      }
    }, () => {
      // permission denied = no longer a member (or the unit was removed): tell the app once
      if (!failed) { failed = true; onError?.(new BackendError("denied", "ไม่ได้อยู่ในบ้านนี้แล้ว")); }
    }));
    return () => {
      stopOutdoor();
      subs.forEach((u) => u());
    };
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
    return (alertList(o) as any[]).slice(0, 200).map((a) => ({
      id: a.key, type: typeof a.type === "string" ? a.type : undefined, ts: num(a.ts) ?? num(a.since) ?? 0, level: a.level === "crit" ? "bad" : a.level === "info" ? "info" : "warn", title: a.title ?? "แจ้งเตือน", text: a.text ?? "",
    }));
  }

  private write(id: string, paths: Record<string, unknown>) {
    return update(ref(this.db), Object.fromEntries(
      Object.entries(paths).map(([path, value]) => [`devices/${id}/${path}`, value]),
    ));
  }

  private cfgPaths(v: Record<string, unknown>) {
    return Object.fromEntries(Object.entries({ ...v, updated_ts: Math.floor(Date.now() / 1000), updated_by: this.uid }).map(([k, x]) => ["config/" + k, x]));
  }

  async setFan(id: string, mode: FanMode) {
    await this.write(id, this.cfgPaths({ fan_mode: mode === "auto" ? "auto" : "manual", manual_fan_pct: FAN_TARGET_PCT[mode] }));
  }
  async setNight(id: string, v: { enabled?: boolean; start?: string; end?: string }) {
    const settings: Record<string, string | boolean> = {};
    if (v.enabled !== undefined) settings.night_enabled = v.enabled;
    if (v.start) settings.night_start = v.start;
    if (v.end) settings.night_end = v.end;
    if (Object.keys(settings).length) await this.write(id, this.cfgPaths(settings));
  }
  async setPmAlert(id: string, v: number) { await this.write(id, this.cfgPaths({ pm_alert: v })); }
  async rename(): Promise<void> { throw householdUnavailable(); }
  async causeFeedback(id: string, causeTs: number, correct: boolean) {
    if (correct) return false;
    await push(ref(this.db, `devices/${id}/feedback`), feedbackRecord({ ts: causeTs }, false));
    return true;
  }
  async resetFilter(id: string) {
    const key = push(ref(this.db, `devices/${id}/ui_cmd`)).key;
    await this.write(id, { [`ui_cmd/${key}`]: uiCmdRecord("reset_filter", this.uid, Math.floor(Date.now() / 1000)) });
  }

  async createInvite(): Promise<{ code: string; expiresTs: number }> { throw householdUnavailable(); }
  async removeMember(): Promise<void> { throw householdUnavailable(); }
  async leaveDevice(id: string, choice: LeaveChoice): Promise<LeaveResult> {
    try {
      return await this.callables.leaveDevice({ deviceId: id, ...choice });
    } catch (error) {
      throw deviceCallableError(error);
    }
  }
  async transferOwner(): Promise<void> { throw householdUnavailable(); }
}
