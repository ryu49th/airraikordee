
export type Role = "owner" | "member";
export type FanMode = "auto" | "quiet" | "strong";

export interface Person { id: string; name: string; color: number; photo?: string }
export interface Member { personId: string; role: Role; joinedTs: number; online: boolean }
export interface Activity { id: string; ts: number; personId: string; text: string; name?: string }

export interface Reading {
  ts: number;
  pm25: number | null;
  outdoorPm25: number | null;
  tempC: number | null;
  rh: number | null;
}

export interface Device {
  id: string;
  room: string;
  online: boolean;
  lastSeenTs: number;
  fanMode: FanMode;
  fanPct: number | null;
  nightEnabled: boolean;
  nightToggle?: boolean;
  nightStart: string;
  nightEnd: string;
  nightFanMax: number;
  pmAlert: number;
  filterPct: number | null;
  filterClogging: boolean;
  fault: string | null;
  node: { ramPct: number | null; diskPct: number | null };
  cause: { key: string; label: string; ts: number } | null;
  charger: { mode: string; batteryPct: number | null; fault: string | null } | null;
}

export interface House {
  id: string;
  name: string;
  device: Device;
  reading: Reading;
  members: Member[];
  people: Record<string, Person>;
  activity: Activity[];
  invite: { code: string; expiresTs: number } | null;
}

export interface AlertRow { id: string; ts: number; type?: string; level: "warn" | "bad" | "info"; title: string; text: string }
export interface HistoryPoint { ts: number; pm25: number | null; tempC: number | null; rh: number | null; fanPct: number | null }
export type Range = "1h" | "24h" | "7d";

export type Unsub = () => void;

export const ALREADY_HAS_DEVICE = "บัญชีนี้ผูกกับเครื่องแล้ว";

export class BackendError extends Error {
  constructor(public code: "bad_code" | "code_used" | "house_full" | "offline" | "denied" | "not_found" | "already_has_device" | "owner_has_members" | "not_member", msg: string) { super(msg); }
}

export type LeaveChoice =
  | { action: "leave" | "deleteForAll" }
  | { action: "transfer"; newOwnerUid: string };
export type LeaveResult = { ok: boolean; released: boolean };

export interface Backend {
  readonly mock: boolean;
  readonly householdEditing: boolean;
  /** demo only: the code the pretend camera "scans" */
  readonly demoCode?: string;
  /** typed fallback for linking LINE, for people who signed in with email */
  lineLinkCode?(): Promise<string>;
  signOut?(): Promise<void>;
  me(): Person;
  houses(): Promise<{ id: string }[]>;
  deviceExists(id: string): Promise<boolean>;
  claimDevice(code: string, room: string): Promise<{ id: string; canName?: boolean }>;
  nameDevice(id: string, code: string, v: { house: string; room: string }): Promise<void>;
  joinHouse(inviteCode: string): Promise<House>;
  watchHouse(houseId: string, cb: (h: House) => void, onError?: (e: BackendError) => void): Unsub;
  history(houseId: string, range: Range): Promise<HistoryPoint[]>;
  alerts(houseId: string): Promise<AlertRow[]>;

  setFan(houseId: string, mode: FanMode): Promise<void>;
  setNight(houseId: string, v: { enabled?: boolean; start?: string; end?: string; fanMax?: number }): Promise<void>;
  setPmAlert(houseId: string, v: number): Promise<void>;
  rename(houseId: string, v: { house?: string; room?: string }): Promise<void>;
  causeFeedback(houseId: string, causeTs: number, correct: boolean): Promise<boolean>;
  resetFilter(houseId: string): Promise<void>;
  resetFault(houseId: string): Promise<void>;

  createInvite(houseId: string): Promise<{ code: string; expiresTs: number }>;
  removeMember(houseId: string, personId: string): Promise<void>;
  leaveDevice(houseId: string, choice: LeaveChoice): Promise<LeaveResult>;
  transferOwner(houseId: string, personId: string): Promise<void>;
}
