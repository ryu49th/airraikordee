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

it("claims at the code step with the default room and goes straight home", async () => {
  const claimDevice = vi.fn(async () => ({ id: "fan-1" }));
  const { onDone } = setup({ claimDevice });
  expect(button("ต่อไป")).toBeUndefined();
  expect(host.textContent).toContain("ขั้นที่ 2 จาก 2");
  type(input(), "ab12cd34");
  act(() => button("ลงทะเบียน")!.click());
  await flush();
  expect(claimDevice).toHaveBeenCalledWith("AB12-CD34", "ห้องนั่งเล่น");
  expect(onDone).toHaveBeenCalledWith({ id: "fan-1" });
  expect(host.textContent).not.toContain("ตั้งชื่อห้อง");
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

it("skips the room step when the room cannot be saved", async () => {
  const rename = vi.fn();
  setup({ claimDevice: vi.fn(async () => ({ id: "a" })), rename }, false);
  type(input(), "AB12CD34");
  act(() => button("ลงทะเบียน")!.click());
  await flush();
  expect(host.textContent).not.toContain("ชื่อห้อง");
  expect(rename).not.toHaveBeenCalled();
});

it("offers an optional room name when multi-user rules are live, and a skip", async () => {
  const rename = vi.fn(async () => {});
  const { onDone } = setup({ claimDevice: vi.fn(async () => ({ id: "a" })), rename }, true);
  type(input(), "AB12CD34");
  act(() => button("ลงทะเบียน")!.click());
  await flush();
  expect(onDone).not.toHaveBeenCalled();
  expect(host.textContent).toContain("ตั้งชื่อห้อง");
  type(input(), "ห้องนอน");
  act(() => button("บันทึก")!.click());
  await flush();
  expect(rename).toHaveBeenCalledWith("a", { room: "ห้องนอน" });
  expect(onDone).toHaveBeenCalledWith({ id: "a" });
});

it("leaves the device registered when the room step is skipped", async () => {
  const rename = vi.fn();
  const { onDone } = setup({ claimDevice: vi.fn(async () => ({ id: "a" })), rename }, true);
  type(input(), "AB12CD34");
  act(() => button("ลงทะเบียน")!.click());
  await flush();
  act(() => button("ข้าม")!.click());
  expect(rename).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalledWith({ id: "a" });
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
  expect(onDone).toHaveBeenCalled();
});
