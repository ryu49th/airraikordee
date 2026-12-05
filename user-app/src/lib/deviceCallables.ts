import { httpsCallable, type Functions } from "firebase/functions";
import { ALREADY_HAS_DEVICE, BackendError } from "./backend";

export type ClaimRequest = { code: string; room: string };
export type ClaimResult = { deviceId: string };

const messages = {
  already_has_device: ALREADY_HAS_DEVICE,
  bad_code: "ไม่พบรหัสนี้",
  code_used: "รหัสนี้ถูกใช้ลงทะเบียนแล้ว",
  owner_has_members: "เลือกย้ายความเป็นเจ้าของหรือลบบ้านสำหรับทุกคน",
  not_member: "คุณไม่ได้อยู่ในบ้านนี้แล้ว",
} as const;

export interface DeviceCallables {
  claimDevice(request: ClaimRequest): Promise<ClaimResult>;
}

export function firebaseDeviceCallables(functions: Functions): DeviceCallables {
  const claim = httpsCallable<ClaimRequest, ClaimResult>(functions, "claimDevice");
  return { claimDevice: async (request) => (await claim(request)).data };
}

export function deviceCallableError(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return error;
  const { code, details } = error as { code?: string; details?: { reason?: string } };
  const reason = details?.reason;
  if (code === "functions/failed-precondition" && reason && Object.hasOwn(messages, reason)) {
    const known = reason as keyof typeof messages;
    return new BackendError(known, messages[known]);
  }
  return error;
}
