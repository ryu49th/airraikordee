// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BackendError, type Backend } from "../lib/backend";
import { World, PEOPLE, mockBackend } from "../lib/world";
import { Register } from "./Register";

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
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);
const input = () => host.querySelector<HTMLInputElement>("input")!;
function type(el: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => { set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const flush = () => act(async () => { await Promise.resolve(); });

function setup(over: Partial<Backend>, editing = false) {
  const base = mockBackend(new World({ tickMs: 0 }), PEOPLE[0].id);
  const { demoCode: _demo, ...rest } = base;
  const be = { ...rest, householdEditing: editing, ...over } as Backend;
  const onDone = vi.fn();
  act(() => root.render(h(Register, { be, onDone, initial: "code" })));
  return { be, onDone };
}

it("claims at the code step with the default room, then asks for names", async () => {
  const claimDevice = vi.fn(async () => ({ id: "fan-1" }));
  const { onDone } = setup({ claimDevice });
  expect(button("ต่อไป")).toBeUndefined();
  expect(host.textContent).toContain("ขั้นที่ 2 จาก 3");
  type(input(), "ab12cd34");
  act(() => button("ลงทะเบียน")!.click());
  await flush();
  expect(claimDevice).toHaveBeenCalledWith("AB12-CD34", "ห้องนั่งเล่น");
  expect(onDone).not.toHaveBeenCalled();
  expect(host.textContent).toContain("ขั้นที่ 3 จาก 3");
});

it("shows busy while claiming and ignores a second tap", async () => {
  let finish!: (v: { id: string }) => void;
  const claimDevice = vi.fn(() => new Promise<{ id: string }>((r) => { finish = r; }));
  setup({ claimDevice });
  type(input(), "AB12CD34");
  act(() => button("ลงทะเบียน")!.click());
  expect(button("กำลังลงทะเบียน…")!.disabled).toBe(true);
  await act(async () => { finish({ id: "x" }); });
  expect(claimDevice).toHaveBeenCalledTimes(1);
});

it("keeps a rejected code and shows the reason under the field", async () => {
  for (const [code, text] of [["bad_code", "ไม่พบรหัสนี้"], ["code_used", "รหัสนี้ถูกใช้ลงทะเบียนแล้ว"], ["not_found", "ไม่พบเครื่อง"]] as const) {
    const claimDevice = vi.fn(async () => { throw new BackendError(code, text); });
    const { onDone } = setup({ claimDevice });
    type(input(), "AB12-CD34");
    act(() => button("ลงทะเบียน")!.click());
    await flush();
    expect(onDone).not.toHaveBeenCalled();
    expect(input().value).toBe("AB12-CD34");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    const note = host.querySelector(`#${input().getAttribute("aria-describedby")}`)!;
    expect(note.textContent).toContain(text);
    expect(button("ลงทะเบียน")!.disabled).toBe(false);
    act(() => root.unmount()); root = createRoot(host);
  }
});

const names = () => [...host.querySelectorAll<HTMLInputElement>("input")];
async function claimed(over: Partial<Backend>) {
  const r = setup({ claimDevice: vi.fn(async () => ({ id: "a" })), ...over });
  type(input(), "AB12CD34");
  act(() => button("ลงทะเบียน")!.click());
  await flush();
  return r;
}

it("saves the place and room names", async () => {
  const nameDevice = vi.fn(async () => {});
  const { onDone } = await claimed({ nameDevice });
  type(names()[0], "คอนโด");
  type(names()[1], "ห้องนอน");
  act(() => button("บันทึก")!.click());
  await flush();
  expect(nameDevice).toHaveBeenCalledWith("a", "AB12-CD34", { house: "คอนโด", room: "ห้องนอน" });
  expect(onDone).toHaveBeenCalledWith({ id: "a" });
});

it("keeps the default names when skipped or left blank", async () => {
  const nameDevice = vi.fn();
  const skipped = await claimed({ nameDevice });
  act(() => button("ข้าม ใช้ชื่อเริ่มต้น")!.click());
  expect(skipped.onDone).toHaveBeenCalledWith({ id: "a" });
  expect(nameDevice).not.toHaveBeenCalled();
  act(() => root.unmount()); root = createRoot(host);
  const blank = await claimed({ nameDevice });
  type(names()[0], ""); type(names()[1], " ");
  act(() => button("บันทึก")!.click());
  await flush();
  expect(blank.onDone).toHaveBeenCalled();
  expect(nameDevice).toHaveBeenCalledWith("a", "AB12-CD34", { house: "บ้านของเรา", room: "ห้องนั่งเล่น" });
});

it("goes straight home when someone else owns the device", async () => {
  const { onDone } = await claimed({ claimDevice: vi.fn(async () => ({ id: "a", canName: false })) });
  expect(onDone).toHaveBeenCalled();
  expect(host.textContent).not.toContain("ขั้นที่ 3 จาก 3");
});

it("asks to confirm a code from the address, then claims at once", async () => {
  history.replaceState(null, "", "/?code=V2LM-5EN8");
  const claimDevice = vi.fn(async () => ({ id: "v" }));
  const { onDone } = setup({ claimDevice });
  expect(host.querySelector('[role="dialog"]')!.textContent).toContain("ลงทะเบียนเครื่อง V2LM-5EN8?");
  expect(claimDevice).not.toHaveBeenCalled();
  act(() => host.querySelector<HTMLButtonElement>('[role="dialog"] button')!.click());
  await flush();
  expect(claimDevice).toHaveBeenCalledWith("V2LM-5EN8", "ห้องนั่งเล่น");
  expect(onDone).not.toHaveBeenCalled();
  expect(host.textContent).toContain("ขั้นที่ 3 จาก 3");
});

it("mentions LINE only for a picture that comes from LINE", () => {
  for (const [photo, line] of [["https://profile.line-scdn.net/a", true], ["https://lh3.googleusercontent.com/a", false]] as const) {
    const base = mockBackend(new World({ tickMs: 0 }), PEOPLE[0].id);
    act(() => root.render(h(Register, { be: { ...base, me: () => ({ ...base.me(), photo }) }, onDone: vi.fn() })));
    expect(host.textContent).toContain("คนในบ้านจะเห็นชื่อและรูป");
    expect(host.textContent!.includes("รูป LINE")).toBe(line);
    act(() => root.unmount()); root = createRoot(host);
  }
});
