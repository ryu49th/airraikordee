import { describe, expect, it, vi } from "vitest";
import { lineToken, type LiffSdk } from "./lineSignIn";

const sdk = (loggedIn: boolean, token: string | null = "t"): LiffSdk => ({ init: async () => {}, isInClient: () => true, isLoggedIn: () => loggedIn, login: vi.fn(), getIDToken: () => token });
const answer = (status: number, body: unknown = {}) => vi.fn(async () => ({ status, ok: status === 200, json: async () => body })) as unknown as typeof fetch;

describe("lineToken", () => {
  (globalThis as { location?: unknown }).location = { href: "https://x.test/register" };
  it("sends the id token and returns the custom token", async () => {
    const f = answer(200, { token: "custom" });
    expect(await lineToken(sdk(true), "https://fn/lineLogin", f)).toBe("custom");
    expect(JSON.parse((f as any).mock.calls[0][1].body)).toEqual({ idToken: "t" });
  });
  it("redirects to LINE login when signed out or the token is stale", async () => {
    const a = sdk(false);
    expect(await lineToken(a, "u", answer(200))).toBeNull();
    expect(a.login).toHaveBeenCalled();
    const b = sdk(true);
    expect(await lineToken(b, "u", answer(401))).toBeNull();
    expect(b.login).toHaveBeenCalled();
  });
  it("fails loudly on a server error or a missing token", async () => {
    await expect(lineToken(sdk(true), "u", answer(502))).rejects.toThrow();
    await expect(lineToken(sdk(true, null), "u", answer(200))).rejects.toThrow();
  });
});
