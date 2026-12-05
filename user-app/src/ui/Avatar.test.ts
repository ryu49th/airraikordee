// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { readHouseMembers } from "../lib/members";
import { Avatar } from "./kit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PHOTO = "https://profile.line-scdn.net/abc";

async function draw(photo?: string) {
  const el = document.createElement("div");
  await act(async () => { createRoot(el).render(h(Avatar, { p: { id: "a", name: "Mai", color: 100, photo } })); });
  return el;
}

it("shows the picture without a referrer and no initials", async () => {
  const el = await draw(PHOTO);
  const img = el.querySelector("img")!;
  expect(img.getAttribute("src")).toBe(PHOTO);
  expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(el.textContent).toBe("");
});

it("falls back to initials when there is no picture or it fails to load", async () => {
  expect((await draw()).textContent).toBe("M");
  const el = await draw(PHOTO);
  await act(async () => { el.querySelector("img")!.dispatchEvent(new Event("error")); });
  expect(el.querySelector("img")).toBeNull();
  expect(el.textContent).toBe("M");
});

it("member entries carry the stored photo, and the signed-in user keeps their own", () => {
  const me = { id: "u1", name: "Mai", color: 160, photo: PHOTO };
  const r = readHouseMembers(me, { u1: true, u2: { name: "Mom", photo: PHOTO + "2" }, u3: { name: "Dad" } }, "u1");
  expect(r.people.u1.photo).toBe(PHOTO);
  expect(r.people.u2.photo).toBe(PHOTO + "2");
  expect(r.people.u3.photo).toBeUndefined();
});
