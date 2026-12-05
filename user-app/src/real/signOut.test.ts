// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Backend } from "../lib/backend";
import RealApp from "./RealApp";

const session = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("firebase/app", () => ({ initializeApp: () => ({}) }));
vi.mock("firebase/functions", () => ({ getFunctions: () => ({}) }));
vi.mock("firebase/database", () => ({ getDatabase: () => ({}), ref: vi.fn(), update: vi.fn() }));
vi.mock("firebase/auth", () => ({
  getAuth: () => ({ authStateReady: async () => {}, currentUser: session.user }),
  onAuthStateChanged: (_: unknown, next: (u: unknown) => void) => { next(session.user); return () => {}; },
}));
vi.mock("../lib/config", () => ({ loadConfig: async () => ({ firebaseConfig: {}, liff: { id: "1-a", loginUrl: "/login" } }) }));
vi.mock("../lib/deviceCallables", () => ({ firebaseDeviceCallables: () => ({}) }));
vi.mock("../AppRoot", () => ({ AppRoot: ({ be }: { be: Backend }) => be.signOut ? "can sign out" : "no sign out" }));

let root: ReturnType<typeof createRoot>;
let host: HTMLElement;

beforeEach(() => {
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
  vi.stubGlobal("liff", { init: async () => {}, isInClient: () => inClient, isLoggedIn: () => true });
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
