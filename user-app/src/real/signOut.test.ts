// @vitest-environment happy-dom
import { act, createElement as h, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Backend } from "../lib/backend";
import RealApp from "./RealApp";

const session = vi.hoisted(() => ({ user: null as unknown }));
const line = vi.hoisted(() => ({ link: null as { userId: string } | null }));
const lookup = vi.fn();
vi.mock("firebase/app", () => ({ initializeApp: () => ({}) }));
vi.mock("firebase/functions", () => ({ getFunctions: () => ({}) }));
vi.mock("firebase/database", () => ({
  getDatabase: () => ({}), ref: (_: unknown, path: string) => path, update: vi.fn(),
  get: async (path: string) => ({ val: () => path === "users/line:U1/line" ? line.link : null }),
}));
vi.mock("firebase/auth", () => ({
  getAuth: () => ({ authStateReady: async () => {}, currentUser: session.user }),
  onAuthStateChanged: (_: unknown, next: (u: unknown) => void) => { next(session.user); return () => {}; },
  signInWithCustomToken: async () => {
    Object.assign(session.user as object, { photoURL: "line-photo" });
  },
}));
vi.mock("../lib/config", () => ({ loadConfig: async () => ({ firebaseConfig: {}, liff: { id: "1-a", loginUrl: "/login" } }) }));
vi.mock("../lib/deviceCallables", () => ({ firebaseDeviceCallables: () => ({}) }));
vi.mock("../AppRoot", () => ({ AppRoot: ({ be }: { be: Backend }) => {
  useEffect(() => { lookup(); }, [be]);
  return be.me().photo ?? (be.signOut ? "can sign out" : "no sign out");
} }));

let root: ReturnType<typeof createRoot>;
let host: HTMLElement;

beforeEach(() => {
  lookup.mockClear();
  line.link = null;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(inClient: boolean, user: object) {
  session.user = user;
  vi.stubGlobal("liff", { init: async () => {}, isInClient: () => inClient, isLoggedIn: () => true, getIDToken: () => "line-id" });
  vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(node: T) => {
    queueMicrotask(() => (node as unknown as HTMLScriptElement).onload?.(new Event("load")));
    return node;
  });
  await act(async () => { root.render(h(RealApp)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

const verified = { uid: "u1", email: "a@example.test", emailVerified: true, providerData: [] };
const unverified = { ...verified, emailVerified: false, providerData: [{ providerId: "password" }] };

it.each([[true, "no sign out"], [false, "can sign out"]])("LINE client %s: the app gets %s", async (inClient, expected) => {
  await open(inClient, verified);
  expect(host.textContent).toBe(expected);
});

it.each([true, false])("LINE client %s: sign out on the verify screen only in a browser", async (inClient) => {
  await open(inClient, unverified);
  expect(host.textContent).toContain("ตรวจสอบการยืนยัน");
  expect(host.textContent?.includes("ออกจากระบบ")).toBe(!inClient);
});

const saved = { ...verified, uid: "line:U1", photoURL: null };
const loginReply = () => Response.json({ token: "h." + btoa(JSON.stringify({ uid: saved.uid })) + ".s" });

it("updates the saved LINE profile without restarting the device lookup", async () => {
  line.link = { userId: "U1" };
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
  await open(true, { ...saved });
  expect(lookup).toHaveBeenCalledTimes(1);
  await act(async () => { finish(loginReply()); });
  expect(host.textContent).toBe("line-photo");
  expect(lookup).toHaveBeenCalledTimes(1);
});

it.each([null, { userId: "U2" }])("skips background LINE login with link %j", async (link) => {
  line.link = link;
  const fetch = vi.fn(async () => loginReply());
  vi.stubGlobal("fetch", fetch);
  await open(true, { ...saved });
  expect(fetch).not.toHaveBeenCalled();
  expect(host.textContent).toBe("no sign out");
});
