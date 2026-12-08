
import {
  ALREADY_HAS_DEVICE, Backend, BackendError, Activity, AlertRow, Device, House, HistoryPoint, LeaveChoice, LeaveResult, Member, Person, Range, Reading, Unsub,
} from "./backend";
import { FAN_LABEL, FAN_TARGET_PCT } from "./fan";
import { causeLabel } from "./logic.js";
import { FULL_MESSAGE, isFull } from "./members";

export const DEMO_CODE = "AB12-CD34";
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(.{4})(?=.)/, "$1-");

export const PEOPLE: Person[] = [
  { id: "p-mai", name: "ใหม่", color: 168 },
  { id: "p-mom", name: "แม่", color: 24 },
  { id: "p-nong", name: "น้องเมย์", color: 300 },
];

type Listener = (h: House | null) => void;

export interface WorldOptions { now?: () => number; seed?: number; tickMs?: number }

export class World {
  now: () => number;
  houses = new Map<string, House>();
  private claims = new Map<string, { deviceId: string; used: boolean }>([
    [DEMO_CODE, { deviceId: "airraikordee-01", used: false }],
    ["EF56-GH78", { deviceId: "airraikordee-02", used: false }],
    ["ZZ99-USED", { deviceId: "airraikordee-03", used: true }],
  ]);
  private listeners = new Map<string, Set<Listener>>();
  private alertLog = new Map<string, AlertRow[]>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private seq = 0;
  private rand: () => number;
  private burst = 0;

  constructor(o: WorldOptions = {}) {
    this.now = o.now ?? (() => Math.floor(Date.now() / 1000));
    let s = (o.seed ?? 7) >>> 0;
    this.rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    if (o.tickMs !== 0) this.timer = setInterval(() => this.tick(), o.tickMs ?? 2000);
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  id(p: string) { return p + "-" + (++this.seq).toString(36); }

  private emit(id: string) {
    const h = this.houses.get(id);
    const copy = h ? structuredClone(h) : null;
    this.listeners.get(id)?.forEach((l) => l(copy));
  }
  private log(h: House, personId: string, text: string) {
    const a: Activity = { id: this.id("a"), ts: this.now(), personId, text };
    h.activity = [a, ...h.activity].slice(0, 30);
  }
  private requireMember(houseId: string, personId: string): { h: House; m: Member } {
    const h = this.houses.get(houseId);
    const m = h?.members.find((x) => x.personId === personId);
    if (!h || !m) throw new BackendError("denied", "ไม่ใช่สมาชิกบ้านนี้");
    return { h, m };
  }

  createHouse(personId: string, code: string, room: string): House {
    const key = norm(code);
    const claim = this.claims.get(key);
    if (!claim) throw new BackendError("bad_code", "ไม่พบรหัสนี้");
    if (claim.used) throw new BackendError("code_used", "รหัสนี้ถูกใช้ลงทะเบียนแล้ว");
    claim.used = true;
    const now = this.now();
    const device: Device = {
      id: claim.deviceId, room: room || "ห้องนั่งเล่น", online: true, lastSeenTs: now,
      fanMode: "auto", fanPct: 25, nightEnabled: true, nightStart: "22:00", nightEnd: "06:00", nightFanMax: 35,
      pmAlert: 35, filterPct: 82, filterClogging: false, fault: null,
      node: { ramPct: 41, diskPct: 38 },
      charger: { mode: "พร้อมชาร์จ", batteryPct: 74, fault: null },
      cause: { key: "cooking", label: causeLabel("cooking"), ts: now },
    };
    const h: House = {
      id: this.id("house"), name: "บ้านของเรา", device,
      reading: { ts: now, pm25: 12, outdoorPm25: 38, tempC: 29.4, rh: 62 },
      members: [{ personId, role: "owner", joinedTs: now, online: true }],
      people: Object.fromEntries(PEOPLE.map((p) => [p.id, p])),
      activity: [], invite: null,
    };
    this.log(h, personId, "ลงทะเบียนเครื่อง");
    this.houses.set(h.id, h);
    this.alertLog.set(h.id, []);
    return structuredClone(h);
  }

  join(personId: string, inviteCode: string): House {
    const code = inviteCode.trim().toUpperCase();
    const now = this.now();
    for (const h of this.houses.values()) {
      if (h.invite && h.invite.code === code) {
        if (h.invite.expiresTs < now) throw new BackendError("bad_code", "รหัสเชิญหมดอายุแล้ว");
        if (!h.members.some((m) => m.personId === personId)) {
          if (isFull(h.members.length)) throw new BackendError("house_full", FULL_MESSAGE);
          h.members.push({ personId, role: "member", joinedTs: now, online: true });
          this.log(h, personId, "เข้าร่วมบ้าน");
        }
        this.emit(h.id);
        return structuredClone(h);
      }
    }
    throw new BackendError("bad_code", "ไม่พบรหัสเชิญนี้");
  }

  tick() {
    const now = this.now();
    const hour = ((now / 3600 + 7) % 24 + 24) % 24;
    this.burst *= 0.93;
    for (const h of this.houses.values()) {
      const d = h.device;
      if (!d.online) { this.emit(h.id); continue; }
      const night = d.nightEnabled && inNight(hour, d.nightStart, d.nightEnd);
      const base = 9 + 4 * Math.sin((hour / 24) * 2 * Math.PI);
      const target = base + this.burst;
      const pm = h.reading.pm25 ?? target;
      let fan = FAN_TARGET_PCT[d.fanMode] ?? autoFan(pm);
      if (night && d.fanMode === "auto") fan = Math.min(fan, d.nightFanMax);
      d.fanPct = fan;
      const next = pm + (target - pm) * (0.12 + fan / 900) + (this.rand() - 0.5) * 0.8;
      h.reading = {
        ts: now, pm25: round1(Math.max(2, next)), outdoorPm25: round1(38 + (this.rand() - 0.5) * 3),
        tempC: round1(29.4 + (this.rand() - 0.5) * 0.3), rh: Math.round(62 + (this.rand() - 0.5) * 2),
      };
      d.lastSeenTs = now;
      const log = this.alertLog.get(h.id)!;
      if (h.reading.pm25! > d.pmAlert && !log.some((a) => a.ts > now - 600)) {
        log.unshift({ id: this.id("al"), ts: now, level: h.reading.pm25! >= 75 ? "bad" : "warn",
          title: "ฝุ่นสูงใน" + d.room, text: `PM2.5 ${Math.round(h.reading.pm25!)} µg/m³ เกินที่ตั้งไว้ ${d.pmAlert}` });
      }
      this.emit(h.id);
    }
  }

  leaveDevice(id: string, personId: string, choice: LeaveChoice): LeaveResult {
    const h = this.houses.get(id);
    const member = h?.members.find((m) => m.personId === personId);
    if (!h || !member) throw new BackendError("not_member", "คุณไม่ได้อยู่ในบ้านนี้แล้ว");

    if (choice.action === "leave" && member.role === "owner" && h.members.length > 1) {
      throw new BackendError("owner_has_members", "เลือกย้ายความเป็นเจ้าของหรือลบบ้านสำหรับทุกคน");
    }
    if (choice.action !== "leave" && member.role !== "owner") {
      throw new BackendError("denied", "เฉพาะเจ้าของทำได้");
    }
    if (choice.action === "transfer") {
      const next = h.members.find((m) => m.personId === choice.newOwnerUid && m.personId !== personId);
      if (!next) throw new BackendError("not_member", "ไม่พบสมาชิก");
      next.role = "owner";
    }
    const released = choice.action === "deleteForAll" || h.members.length === 1;
    if (released) {
      this.houses.delete(id);
      this.alertLog.delete(id);
      this.offlineAt.delete(id);
    } else {
      h.members = h.members.filter((m) => m.personId !== personId);
      this.log(h, personId, "ออกจากบ้าน");
    }
    this.emit(id);
    return { ok: true, released };
  }

  get cooking() { return this.burst > 5; }
  setCooking(on: boolean) { this.burst = on ? Math.max(this.burst, 90) : 0; }
  cook() { this.setCooking(true); }
  private offlineAt = new Map<string, number>();
  offlineFor(houseId: string): number | null {
    const t = this.offlineAt.get(houseId);
    return t === undefined ? null : Math.max(0, this.now() - t);
  }
  setOnline(houseId: string, v: boolean) {
    const h = this.houses.get(houseId);
    if (!h) return;
    h.device.online = v;
    if (v) this.offlineAt.delete(houseId); else if (!this.offlineAt.has(houseId)) this.offlineAt.set(houseId, this.now());
    this.emit(houseId);
  }

  watch(houseId: string, cb: Listener): Unsub {
    let set = this.listeners.get(houseId);
    if (!set) this.listeners.set(houseId, (set = new Set()));
    set.add(cb);
    queueMicrotask(() => this.emit(houseId));
    return () => void set!.delete(cb);
  }
  alertsOf(houseId: string): AlertRow[] { return structuredClone(this.alertLog.get(houseId) ?? []); }

  history(houseId: string, range: Range): HistoryPoint[] {
    const h = this.houses.get(houseId);
    const now = this.now();
    const spec = { "1h": [60, 60], "24h": [288, 300], "7d": [336, 1800] } as const;
    const [n, step] = spec[range];
    const out: HistoryPoint[] = [];
    let s = 99;
    const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = n - 1; i >= 0; i--) {
      const t = now - i * step;
      const hr = ((t / 3600 + 7) % 24 + 24) % 24;
      let pm = 9 + 4 * Math.sin((hr / 24) * 2 * Math.PI);
      for (const peak of [7, 12, 18.5]) pm += 45 * Math.exp(-((hr - peak) ** 2) / 0.15);
      pm = Math.max(2, pm + (r() - 0.5) * 4);
      if (i < 12) pm += ((h?.reading.pm25 ?? pm) - pm) * (1 - i / 12);   // the last hour ends at what the room reads now
      out.push({ ts: t, pm25: round1(pm),
        tempC: round1(28 + 3 * Math.sin(((hr - 2) / 24) * 2 * Math.PI)), rh: Math.round(65 + 10 * Math.cos((hr / 24) * 2 * Math.PI)),
        fanPct: autoFan(pm) });
    }
    return out;
  }

  mutate(houseId: string, personId: string, text: string | null, fn: (h: House, m: Member) => void) {
    const { h, m } = this.requireMember(houseId, personId);
    fn(h, m);
    if (text) this.log(h, personId, text);
    this.emit(houseId);
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;
function autoFan(pm: number) { return pm <= 15 ? 25 : pm <= 35 ? 45 : pm <= 55 ? 70 : 100; }
function minutes(hhmm: string) { const [a, b] = hhmm.split(":").map(Number); return a * 60 + b; }
function inNight(hour: number, start: string, end: string) {
  const m = hour * 60, s = minutes(start), e = minutes(end);
  return s <= e ? m >= s && m < e : m >= s || m < e;
}

export function mockBackend(world: World, personId: string): Backend {
  const me = PEOPLE.find((p) => p.id === personId)!;
  const myHouses = () => [...world.houses.values()].filter((h) => h.members.some((m) => m.personId === personId));
  const delay = <T,>(v: T, ms = 350) => new Promise<T>((res) => setTimeout(() => res(v), ms));
  return {
    mock: true,
    householdEditing: true,
    demoCode: DEMO_CODE,
    me: () => me,
    houses: async () => myHouses().map((h) => ({ id: h.id, name: h.name })),
    deviceExists: async (id) => world.houses.has(id),
    claimDevice: async (code, room) => {
      await delay(null, 500);
      if (myHouses().length) throw new BackendError("already_has_device", ALREADY_HAS_DEVICE);
      return world.createHouse(personId, code, room);
    },
    joinHouse: async (code) => { await delay(null, 400); return world.join(personId, code); },
    watchHouse: (id, cb, onError) => world.watch(id, (h) => {
      if (!h?.members.some((m) => m.personId === personId)) onError?.(new BackendError("denied", "ไม่ได้อยู่ในบ้านนี้แล้ว"));
      else cb(h);
    }),
    history: async (id, range) => world.history(id, range),
    alerts: async (id) => world.alertsOf(id),

    setFan: async (id, mode) => world.mutate(id, personId, `ปรับพัดลมเป็นโหมด${FAN_LABEL[mode]}`, (h) => { h.device.fanMode = mode; }),
    setNight: async (id, v) => world.mutate(id, personId, "ตั้งโหมดกลางคืน", (h) => {
      const d = h.device;
      if (v.enabled !== undefined) d.nightEnabled = v.enabled;
      if (v.start) d.nightStart = v.start;
      if (v.end) d.nightEnd = v.end;
      if (v.fanMax !== undefined) d.nightFanMax = v.fanMax;
    }),
    setPmAlert: async (id, v) => world.mutate(id, personId, `ตั้งแจ้งเตือนฝุ่นที่ ${v}`, (h) => { h.device.pmAlert = v; }),
    nameDevice: async (id, _code, v) => world.mutate(id, personId, "เปลี่ยนชื่อ", (h) => { h.name = v.house; h.device.room = v.room; }),
    rename: async (id, v) => world.mutate(id, personId, "เปลี่ยนชื่อ", (h) => {
      if (v.house) h.name = v.house.trim().slice(0, 30);
      if (v.room) h.device.room = v.room.trim().slice(0, 30);
    }),
    causeFeedback: async () => { await delay(null, 300); return false; },
    resetFault: async (id) => world.mutate(id, personId, "รีเซ็ตที่ชาร์จ", (h) => { if (h.device.charger) h.device.charger = { ...h.device.charger, mode: "พร้อมชาร์จ", fault: null }; }),
    resetFilter: async (id) => world.mutate(id, personId, "เปลี่ยนไส้กรองใหม่", (h) => { h.device.filterPct = 100; h.device.filterClogging = false; }),

    createInvite: async (id) => {
      let out = { code: "", expiresTs: 0 };
      world.mutate(id, personId, null, (h, m) => {
        if (m.role !== "owner") throw new BackendError("denied", "เฉพาะเจ้าของเชิญได้");
        if (isFull(h.members.length)) throw new BackendError("house_full", FULL_MESSAGE);
        const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
        let c = ""; for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
        out = { code: c, expiresTs: world.now() + 86400 };
        h.invite = out;
      });
      return out;
    },
    removeMember: async (id, pid) => world.mutate(id, personId, null, (h, m) => {
      if (m.role !== "owner") throw new BackendError("denied", "เฉพาะเจ้าของลบสมาชิกได้");
      if (pid === personId) throw new BackendError("denied", "เจ้าของลบตัวเองไม่ได้");
      const name = h.people[pid]?.name ?? "";
      h.members = h.members.filter((x) => x.personId !== pid);
      world.mutate(id, personId, `เชิญ ${name} ออกจากบ้าน`, () => {});
    }),
    leaveDevice: async (id, choice) => world.leaveDevice(id, personId, choice),
    transferOwner: async (id, pid) => world.mutate(id, personId, `โอนความเป็นเจ้าของให้ ${world.houses.get(id)?.people[pid]?.name ?? ""}`, (h, m) => {
      if (m.role !== "owner") throw new BackendError("denied", "เฉพาะเจ้าของโอนได้");
      const t = h.members.find((x) => x.personId === pid);
      if (!t) throw new BackendError("not_found", "ไม่พบสมาชิก");
      m.role = "member"; t.role = "owner";
    }),
  };
}

export type { Reading };
