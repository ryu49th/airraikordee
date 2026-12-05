// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { trackInputModality } from "./inputModality";

it("marks pointer input and clears the mark on keyboard use", () => {
  trackInputModality();
  const root = document.documentElement;
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(root.dataset.input).toBe("pointer");
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }));
  expect(root.dataset.input).toBe("pointer");
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  expect(root.dataset.input).toBeUndefined();
});
