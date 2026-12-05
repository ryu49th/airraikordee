// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Sheet, SheetHost } from "./Sheet";
import { createSheetDrag } from "../lib/swipe";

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderSheet(inline: boolean, onClose = vi.fn(), drag = createSheetDrag()) {
  act(() => root.render(h(SheetHost.Provider, { value: { el: host, modal: false, inline, focusOnOpen: true, drag } },
    h(Sheet, { label: "Sheet", onClose, swipeToOpen: true, children: "Contents" }),
  )));
}

it("switches a mounted sheet between dialog and inline layouts in both directions", () => {
  renderSheet(false);
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  renderSheet(true);
  expect(host.querySelector("section")?.textContent).toContain("Contents");
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  renderSheet(false);
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
});

it("cancels a settling close when the dialog closes before its timer", () => {
  vi.useFakeTimers();
  const close = vi.fn();
  const drag = createSheetDrag();
  renderSheet(false, close, drag);
  const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
  Object.defineProperty(dialog, "offsetHeight", { value: 400 });
  drag.move(40);
  drag.finish(40, 0.1);

  act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  vi.advanceTimersByTime(200);
  expect(close).toHaveBeenCalledOnce();
});

it("cancels a settling close when switching to the inline layout", () => {
  vi.useFakeTimers();
  const close = vi.fn();
  const drag = createSheetDrag();
  renderSheet(false, close, drag);
  const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
  Object.defineProperty(dialog, "offsetHeight", { value: 400 });
  drag.move(40);
  drag.finish(40, 0.1);

  renderSheet(true, close, drag);
  vi.advanceTimersByTime(200);
  expect(close).not.toHaveBeenCalled();
});
