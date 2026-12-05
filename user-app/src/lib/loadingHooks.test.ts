// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDelayed, useSlow } from "./loading";

let root: ReturnType<typeof createRoot>;
let host: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

function Probe({ active }: { active: boolean }) {
  return h("p", null, `${useDelayed(active)}|${useSlow(active)}`);
}
const show = (active: boolean) => act(() => root.render(h(Probe, { active })));
const text = () => host.textContent;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it("useDelayed shows nothing under 300 ms and keeps the indicator for 400 ms once shown", () => {
  show(true); wait(299);
  expect(text()).toBe("false|fast");
  show(false); wait(1000);
  expect(text()).toBe("false|fast");
  show(true); wait(300);
  expect(text()).toBe("true|fast");
  wait(100); show(false); wait(299);
  expect(text()).toBe("true|fast");
  wait(1);
  expect(text()).toBe("false|fast");
});

it("useSlow says slow at 4 s, long at 10 s, and resets when the wait ends", () => {
  show(true); wait(3999);
  expect(text()).toContain("|fast");
  wait(1);
  expect(text()).toContain("|slow");
  wait(6000);
  expect(text()).toContain("|long");
  show(false);
  expect(text()).toContain("|fast");
});
