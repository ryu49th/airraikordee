import { describe, expect, it } from "vitest";
import { isLinkedAddRoute, routeOf } from "./route";
import { startLiff } from "./liff";

const at = (u: string) => routeOf(new URL(u, "https://example.test"));

describe("routeOf", () => {
  it("reads path, hash and liff.state under any base path", () => {
    expect(at("/register")).toBe("register");
    expect(at("/app/user/add")).toBe("add");
    expect(at("/app/#/add")).toBe("add");
    expect(at("/?liff.state=%2Fregister")).toBe("register");
    expect(at("/?liff.state=%2Fadd%3Fx%3D1")).toBe("add");
    expect(at("/")).toBeNull();
    expect(at("/index.html?view=app")).toBeNull();
  });
});

describe("startLiff", () => {
  const sdk = (inClient: boolean, fail = false) => async () => ({ init: async () => { if (fail) throw new Error("x"); }, isInClient: () => inClient });
  it("reports where the page is running and never throws", async () => {
    expect(await startLiff(undefined, sdk(true))).toBe("off");
    expect(await startLiff("1-a", sdk(true))).toBe("line");
    expect(await startLiff("1-a", sdk(false))).toBe("browser");
    expect(await startLiff("1-a", sdk(false, true))).toBe("failed");
    expect(await startLiff("1-a", async () => { throw new Error("offline"); })).toBe("failed");
  });
});

describe("linked /add route", () => {
  it("shows the invite entry only when /add has an active device", () => {
    expect(isLinkedAddRoute("add", "fan")).toBe(true);
    expect(isLinkedAddRoute("add", null)).toBe(false);
    expect(isLinkedAddRoute("register", "fan")).toBe(false);
    expect(isLinkedAddRoute(null, "fan")).toBe(false);
  });
});
