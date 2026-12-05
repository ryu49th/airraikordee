// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "firebase/database";
import { FirebaseBackend } from "../lib/firebaseBackend";
import { World, DEMO_CODE, PEOPLE, mockBackend } from "../lib/world";
import { SheetHost } from "../ui/Sheet";
import Details from "./Details";
import { Home } from "./Home";
import { Members } from "./Members";
import { Register } from "./Register";

vi.mock("../ui/Airflow", () => ({ Airflow: () => null }));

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
  vi.unstubAllGlobals();
});

function fixture() {
  const world = new World({ tickMs: 0 });
  const demo = mockBackend(world, PEOPLE[0].id);
  const house = world.createHouse(demo.me().id, DEMO_CODE, "ห้อง");
  const firebase = new FirebaseBackend({} as Database, demo.me().id, demo.me(), {
    claimDevice: vi.fn(),
    leaveDevice: vi.fn(),
  });
  vi.spyOn(firebase, "history").mockResolvedValue([]);
  return { demo, firebase, house, world };
}

function button(label: string) {
  return [...host.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);
}

it("shows household editing and the night switch only in the demo", async () => {
  const { demo, firebase, house, world } = fixture();
  world.join(PEOPLE[1].id, (await demo.createInvite(house.id)).code);
  const sharedHouse = world.houses.get(house.id)!;
  const onClose = vi.fn();
  const onDetach = vi.fn();
  for (const be of [firebase, demo]) {
    await act(async () => root.render(h(SheetHost.Provider, { value: { el: host, inline: true, modal: false, focusOnOpen: false } },
      h(Register, { be, onDone: vi.fn() }),
      h(Members, { be, house: sharedHouse, onClose, onDetach }),
      h(Details, { be, house, onClose, onDetach }),
    )));
    expect(Boolean(button("มีรหัสเชิญจากคนในบ้าน"))).toBe(be.mock);
    expect(Boolean(button("คัดลอกรหัส"))).toBe(be.mock);
    expect(Boolean(button("จัดการ"))).toBe(be.mock);
    if (be.mock) {
      act(() => button("จัดการ")!.click());
      expect(button("ให้เป็นเจ้าของ")).toBeDefined();
      expect(button("เชิญออก")).toBeDefined();
    }

    act(() => button("ตั้งค่า")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(Boolean(host.querySelector('input[id$="hname"]'))).toBe(be.mock);
    expect(Boolean(host.querySelector('[role="switch"]'))).toBe(be.mock);
    expect(host.querySelectorAll("select")).toHaveLength(2);
    expect(host.textContent?.includes(`${house.device.nightFanMax}%`)).toBe(be.mock);
  }
});

it("unlocks fan controls when a write of the current mode finishes", async () => {
  const { demo, house } = fixture();
  let finish!: () => void;
  const write = vi.spyOn(demo, "setFan").mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  act(() => root.render(h(Home, { be: demo, house, paused: true, panel: null, onDetails: vi.fn(), onMembers: vi.fn() })));
  const current = host.querySelector<HTMLButtonElement>('[data-id="auto"]')!;
  const strong = host.querySelector<HTMLButtonElement>('[data-id="strong"]')!;

  act(() => {
    current.click();
    strong.click();
  });
  expect(write).toHaveBeenCalledExactlyOnceWith(house.id, "auto");
  expect(current.disabled).toBe(true);

  await act(async () => finish());
  expect(current.disabled).toBe(false);
  act(() => strong.click());
  expect(write).toHaveBeenLastCalledWith(house.id, "strong");
  await act(async () => {});
});

it("keeps a cause answer locked across tab changes and acknowledges yes without claiming it was saved", async () => {
  const { firebase, house } = fixture();
  house.device.cause = { key: "dust", ts: 123, label: "ฝุ่น" };
  let finish!: (written: boolean) => void;
  const answer = vi.spyOn(firebase, "causeFeedback").mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));

  await act(async () => root.render(h(SheetHost.Provider, { value: { el: host, inline: true, modal: false, focusOnOpen: false } },
    h(Details, { be: firebase, house, onClose: vi.fn(), onDetach: vi.fn() }),
  )));
  act(() => {
    button("ใช่")!.click();
    button("ไม่ใช่")!.click();
  });
  expect(answer).toHaveBeenCalledExactlyOnceWith(house.id, 123, true);
  act(() => button("ตั้งค่า")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await act(async () => button("ประวัติ")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(button("ไม่ใช่")?.disabled).toBe(true);

  await act(async () => finish(false));
  expect(host.textContent).toContain("ขอบคุณสำหรับคำตอบ");
  expect(host.textContent).not.toContain("บันทึกคำตอบแล้ว");
  expect(button("ไม่ใช่")).toBeUndefined();
});
