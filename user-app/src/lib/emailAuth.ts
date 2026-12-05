export const RESET_NOTICE = "หากอีเมลนี้มีบัญชี ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่";
export const VERIFY_WAIT_MS = 60_000;
export const UNVERIFIED_EMAIL = "ยังไม่ยืนยันอีเมล";
const INVALID_EMAIL = "กรอกอีเมลให้ถูกต้อง";
const SIGN_IN_ERROR = "อีเมลหรือรหัสผ่านไม่ถูกต้อง";

type EmailAction = "signin" | "signup" | "reset" | "verify" | "signout";

export function emailErrorMessage(error: unknown, action: EmailAction): string {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  switch (code) {
    case "auth/invalid-email":
    case "auth/missing-email":
      return INVALID_EMAIL;
    case "auth/too-many-requests":
    case "auth/quota-exceeded":
      return "ลองบ่อยเกินไป รอสักครู่แล้วลองใหม่";
    case "auth/network-request-failed":
      return "เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่";
  }

  if (action === "signin") return SIGN_IN_ERROR;
  if (action === "reset") return RESET_NOTICE;
  if (action === "signup") {
    switch (code) {
      case "auth/weak-password":
      case "auth/password-does-not-meet-requirements":
        return "รหัสผ่านสั้นหรือเดาง่ายเกินไป ตั้งรหัสผ่านใหม่";
      case "auth/email-already-in-use":
        return "อีเมลนี้ใช้สมัครไม่ได้ หากเคยสมัครแล้วลองเข้าสู่ระบบ";
      default:
        return "สมัครไม่สำเร็จ ลองใหม่อีกครั้ง";
    }
  }
  return action === "verify" ? "ยืนยันอีเมลไม่สำเร็จ ลองใหม่อีกครั้ง" : "ออกจากระบบไม่สำเร็จ ลองใหม่อีกครั้ง";
}

export function requiresEmailVerification(user: {
  emailVerified: boolean;
  providerData: readonly { providerId: string }[];
}) {
  return !user.emailVerified && user.providerData.some(({ providerId }) => providerId === "password");
}

export function secondsUntilResend(availableAt: number, now: number) {
  return Math.max(0, Math.ceil((availableAt - now) / 1000));
}
