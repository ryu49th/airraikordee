import { describe, expect, it } from "vitest";
import { emailErrorMessage, requiresEmailVerification, RESET_NOTICE, secondsUntilResend, VERIFY_WAIT_MS } from "./emailAuth";

const error = (code: string) => ({ code: "auth/" + code });

describe("email authentication", () => {
  it("gates unverified password accounts and lets verified or LINE accounts through", () => {
    const password = [{ providerId: "password" }];
    expect(requiresEmailVerification({ providerData: password, emailVerified: false })).toBe(true);
    expect(requiresEmailVerification({ providerData: password, emailVerified: true })).toBe(false);
    expect(requiresEmailVerification({ providerData: [], emailVerified: false })).toBe(false);
  });

  it.each([
    ["weak-password", "รหัสผ่านสั้นหรือเดาง่ายเกินไป ตั้งรหัสผ่านใหม่"],
    ["email-already-in-use", "อีเมลนี้ใช้สมัครไม่ได้ หากเคยสมัครแล้วลองเข้าสู่ระบบ"],
    ["invalid-email", "กรอกอีเมลให้ถูกต้อง"],
    ["too-many-requests", "ลองบ่อยเกินไป รอสักครู่แล้วลองใหม่"],
    ["network-request-failed", "เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่"],
  ])("shows Thai feedback for %s", (code, message) => {
    expect(emailErrorMessage(error(code), "signup")).toBe(message);
  });

  it.each(["user-not-found", "wrong-password", "user-disabled", "invalid-credential", "email-already-in-use"])(
    "keeps sign-in and reset responses neutral for %s",
    (code) => {
      expect(emailErrorMessage(error(code), "signin")).toBe("อีเมลหรือรหัสผ่านไม่ถูกต้อง");
      expect(emailErrorMessage(error(code), "reset")).toBe(RESET_NOTICE);
    },
  );

  it("keeps rate limits and network issues visible during password reset", () => {
    expect(emailErrorMessage(error("too-many-requests"), "reset")).not.toBe(RESET_NOTICE);
    expect(emailErrorMessage(error("network-request-failed"), "reset")).not.toBe(RESET_NOTICE);
  });

  it("allows another verification email only after one minute", () => {
    const start = 10_000;
    const availableAt = start + VERIFY_WAIT_MS;
    expect(secondsUntilResend(availableAt, start)).toBe(60);
    expect(secondsUntilResend(availableAt, availableAt - 1)).toBe(1);
    expect(secondsUntilResend(availableAt, availableAt)).toBe(0);
    expect(secondsUntilResend(availableAt, availableAt + 1000)).toBe(0);
  });
});
