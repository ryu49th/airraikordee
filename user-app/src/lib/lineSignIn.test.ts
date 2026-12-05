import { describe, expect, it, vi } from "vitest";
import { lineToken, refreshLineProfile, type LiffSdk } from "./lineSignIn";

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

describe("refreshLineProfile", () => {
  const custom = (uid: string) => "h." + btoa(JSON.stringify({ uid })) + ".s";
  const run = async (user: { uid: string; photoURL: string | null }, reply: ReturnType<typeof answer>, liff = sdk(true)) => {
    const signIn = vi.fn(async () => {});
    await refreshLineProfile(user, liff, "u", async () => true, signIn, reply);
    return { signIn, reply, liff };
  };
  it("signs in again for a LINE account without a picture", async () => {
    const { signIn, reply } = await run({ uid: "line:U1", photoURL: null }, answer(200, { token: custom("line:U1") }));
    expect(signIn).toHaveBeenCalledWith(custom("line:U1"));
    expect(reply).toHaveBeenCalledWith("u", expect.objectContaining({ body: JSON.stringify({ idToken: "t", refreshUid: "line:U1" }) }));
  });
  it("does nothing when there is a picture or another kind of account", async () => {
    for (const user of [{ uid: "line:U1", photoURL: "p" }, { uid: "abc", photoURL: null }])
      expect((await run(user, answer(200))).reply).not.toHaveBeenCalled();
  });
  it("keeps the session when the answer is for another account or the token is stale, without a redirect", async () => {
    expect((await run({ uid: "line:U1", photoURL: null }, answer(200, { token: custom("other") }))).signIn).not.toHaveBeenCalled();
    const stale = await run({ uid: "line:U1", photoURL: null }, answer(401));
    expect(stale.signIn).not.toHaveBeenCalled();
    expect(stale.liff.login).not.toHaveBeenCalled();
  });
});
