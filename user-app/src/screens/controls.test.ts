// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppRoot } from "../AppRoot";
import { CONTROL_CENTRE_QUERY } from "../lib/layout";
import { pmHistoryWindow } from "./HistoryChart";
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
  vi.useRealTimers();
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

it("keeps the existing settings for a real device without night toggle support", async () => {
  const { demo, firebase, house, world } = fixture();
  world.join(PEOPLE[1].id, (await demo.createInvite(house.id)).code);
  const sharedHouse = world.houses.get(house.id)!;
  const onClose = vi.fn();
  const onDetach = vi.fn();
  for (const be of [firebase, demo]) {
    house.device.nightEnabled = be.mock;
    await act(async () => root.render(h(SheetHost.Provider, { value: { el: host, inline: true, modal: false, focusOnOpen: false } },
      h(Register, { be, onDone: vi.fn() }),
      h(Members, { be, house: sharedHouse, onClose, onDetach }),
      h(Details, { be, house, onDetach }),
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
    expect([...host.querySelectorAll("select")].every((el) => !el.disabled)).toBe(true);
    expect(host.textContent?.includes(`${house.device.nightFanMax}%`)).toBe(be.mock);
  }
});

it("toggles night mode on a supported real device and retries failed writes", async () => {
  const { firebase, house } = fixture();
  house.device.nightToggle = true;
  let fail!: (reason: Error) => void;
  const write = vi.spyOn(firebase, "setNight").mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }))
    .mockResolvedValue(undefined);
  const render = () => root.render(h(SheetHost.Provider, { value: { el: host, inline: true, modal: false, focusOnOpen: false } },
    h(Details, { be: firebase, house, onDetach: vi.fn() }),
  ));
  await act(async () => render());
  act(() => button("ตั้งค่า")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
  const pickers = [...host.querySelectorAll("select")];
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(pickers).toHaveLength(2);
  expect(pickers.every((el) => !el.disabled)).toBe(true);

  act(() => toggle.click());
  expect(toggle.disabled).toBe(true);
  expect(write).toHaveBeenCalledExactlyOnceWith(house.id, { enabled: false });
  await act(async () => fail(new Error("write failed")));
  expect(toggle.disabled).toBe(false);
  expect(host.textContent).toContain("บันทึกไม่สำเร็จ");
  await act(async () => button("ลองใหม่")!.click());
  expect(write.mock.calls).toEqual([[house.id, { enabled: false }], [house.id, { enabled: false }]]);

  house.device.nightEnabled = false;
  act(() => render());
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(pickers.every((el) => el.disabled)).toBe(true);
  expect(host.textContent).toContain("ปิดโหมดกลางคืนอยู่");
  await act(async () => toggle.click());
  expect(write).toHaveBeenLastCalledWith(house.id, { enabled: true });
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

it.each([["quiet", 30], ["strong", 100]] as const)("waits for newer telemetry reporting the exact %s speed", async (mode, target) => {
  const { firebase, house } = fixture();
  const sentTs = house.device.lastSeenTs;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(sentTs * 1000 + 500);
  let finish!: () => void;
  vi.spyOn(firebase, "setFan").mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  const render = () => act(() => root.render(h(Home, { be: firebase, house, paused: true, panel: null, onDetails: vi.fn(), onMembers: vi.fn() })));
  render();
  expect([...host.querySelectorAll(".fan-card button[data-id]")].map((b) => b.textContent)).toEqual(["เบา", "อัตโนมัติ", "แรงสุด"]);
  const control = host.querySelector<HTMLButtonElement>(`[data-id="${mode}"]`)!;
  act(() => control.click());

  Object.assign(house.device, { fanMode: mode, fanPct: target });
  render();
  await act(async () => finish());
  expect(control.disabled).toBe(true);
  expect(host.textContent).toContain("รอเครื่องยืนยัน");

  Object.assign(house.device, { lastSeenTs: sentTs + 1, fanPct: target - 1 });
  render();
  expect(control.disabled).toBe(true);

  Object.assign(house.device, { lastSeenTs: sentTs + 2, fanPct: target });
  render();
  expect(control.disabled).toBe(false);
});

it("shows the no-response toast and retries when only config confirms the fan request", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  const { firebase, house } = fixture();
  const write = vi.spyOn(firebase, "setFan").mockResolvedValue(undefined);
  const render = () => act(() => root.render(h(Home, { be: firebase, house, paused: true, panel: null, onDetails: vi.fn(), onMembers: vi.fn() })));
  render();
  const strong = host.querySelector<HTMLButtonElement>('[data-id="strong"]')!;
  await act(async () => strong.click());
  house.device.fanMode = "strong";
  render();

  act(() => vi.advanceTimersByTime(59_000));
  expect(strong.disabled).toBe(true);
  act(() => vi.advanceTimersByTime(1_000));
  expect(host.textContent).toContain("เครื่องยังไม่ตอบ");
  expect(strong.disabled).toBe(false);
  await act(async () => button("ลองใหม่")!.click());
  expect(write.mock.calls).toEqual([[house.id, "strong"], [house.id, "strong"]]);
});

it("uses a fresh fan report for auto even if the speed stays the same", async () => {
  const { firebase, house } = fixture();
  const sentTs = house.device.lastSeenTs;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(sentTs * 1000);
  vi.spyOn(firebase, "setFan").mockResolvedValue(undefined);
  const render = () => act(() => root.render(h(Home, { be: firebase, house, paused: true, panel: null, onDetails: vi.fn(), onMembers: vi.fn() })));
  render();
  const auto = host.querySelector<HTMLButtonElement>('[data-id="auto"]')!;
  await act(async () => auto.click());
  expect(auto.disabled).toBe(true);
  expect(host.textContent).toContain("รอข้อมูลจากเครื่อง");

  Object.assign(house.device, { lastSeenTs: sentTs + 1, fanPct: null });
  render();
  expect(auto.disabled).toBe(true);

  Object.assign(house.device, { lastSeenTs: sentTs + 2, fanPct: 25 });
  render();
  expect(auto.disabled).toBe(false);
});

it("keeps a cause answer locked across tab changes and acknowledges yes without claiming it was saved", async () => {
  const { firebase, house } = fixture();
  house.device.cause = { key: "dust", ts: 123, label: "ฝุ่น" };
  let finish!: (written: boolean) => void;
  const answer = vi.spyOn(firebase, "causeFeedback").mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));

  await act(async () => root.render(h(SheetHost.Provider, { value: { el: host, inline: true, modal: false, focusOnOpen: false } },
    h(Details, { be: firebase, house, onDetach: vi.fn() }),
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

it("uses the control centre only for wide, tall web viewports and opens the existing panels", async () => {
  const { demo, house } = fixture();
  let viewport = { width: 1366, height: 719 };
  const queries = new Map<string, MediaQueryList>();
  vi.stubGlobal("matchMedia", (media: string) => {
    if (!queries.has(media)) {
      const target = new EventTarget();
      Object.defineProperties(target, {
        media: { value: media },
        matches: { get: () => {
          const width = Number(media.match(/min-width: (\d+)/)?.[1] ?? 0);
          const height = Number(media.match(/min-height: (\d+)/)?.[1] ?? 0);
          return viewport.width >= width && viewport.height >= height;
        } },
      });
      queries.set(media, target as unknown as MediaQueryList);
    }
    return queries.get(media);
  });
  const history = vi.spyOn(demo, "history").mockResolvedValue([]);
  const render = (phone: boolean) => act(async () => root.render(h(AppRoot, { be: demo, phone, modal: false })));
  const resize = (width: number, height: number) => act(async () => {
    viewport = { width, height };
    for (const mq of queries.values()) mq.dispatchEvent(new Event("change"));
  });

  await render(true);
  expect(host.querySelector(".live-home")).not.toBeNull();
  expect(history).not.toHaveBeenCalled();
  await render(false);
  expect(host.querySelector(".control-centre")).toBeNull();
  await resize(1023, 768);
  expect(host.querySelector(".control-centre")).toBeNull();
  await resize(1024, 720);
  expect(queries.has(CONTROL_CENTRE_QUERY)).toBe(true);
  expect(host.querySelector(".live-home")).toBeNull();
  expect(host.querySelector(".control-centre")).not.toBeNull();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>(".cc-summary-heading button")!.click());
  await vi.waitFor(() => expect(host.querySelector('[role="tab"][data-state="active"]')?.textContent).toBe("เครื่อง"));
  expect(button("ตั้งค่า")).toBeDefined();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="ปิดรายละเอียด"]')!.click());
  await act(async () => host.querySelector<HTMLButtonElement>(".cc-members")!.click());
  expect(host.querySelector('[role="dialog"]')?.textContent).toContain("สมาชิก");
  await act(async () => host.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="ปิด"]')!.click());
  await vi.waitFor(() => expect(history).toHaveBeenCalledWith(house.id, "24h"));
  await render(true);
  expect(host.querySelector(".live-home")).not.toBeNull();
  expect(host.querySelector(".control-centre")).toBeNull();
});

it("uses reported desktop readings, real fan targets and the command retry and confirmation flow", async () => {
  const { firebase, house } = fixture();
  const seen = house.device.lastSeenTs;
  const send = vi.spyOn(firebase, "setFan").mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue(undefined);
  vi.spyOn(firebase, "alerts").mockResolvedValue([{ id: "1", ts: seen, level: "warn", title: "ฝุ่นสูง", text: "" }]);
  Object.assign(house.device, { fanPct: 42, pmAlert: 55, filterPct: 24, filterClogging: true });
  Object.assign(house.reading, { pm25: 31 });
  const render = () => act(async () => root.render(h(Home, {
    be: firebase, house, desktop: true, paused: false, panel: null, onDetails: vi.fn(), onMembers: vi.fn(),
  })));
  await render();
  const strong = host.querySelector<HTMLButtonElement>('[data-mode="strong"]')!;
  expect(strong.textContent).toBe("แรงสุด");
  expect(host.querySelector('[data-mode="quiet"]')?.textContent).toBe("เบา");
  expect(host.querySelector('[data-mode="auto"]')?.textContent).toBe("อัตโนมัติ");
  expect(host.querySelector('.cc-manual [data-mode="auto"]')).toBeNull();
  expect(host.querySelector(".cc-speed")?.textContent).toBe("42%");
  expect(host.querySelector(".cc-pm")?.textContent).toBe("31 µg/m³");
  expect(host.textContent).toContain("อัตโนมัติ: ความแรงตามค่าฝุ่น");
  expect(host.textContent).toContain("เกณฑ์เตือน 55");
  expect(host.textContent).toContain("ไส้กรองเริ่มตัน");
  expect(host.querySelector(".cc-alert-title")?.textContent).toBe("ฝุ่นสูง");
  expect(host.textContent).not.toContain("ฝุ่นนอกบ้าน");

  await act(async () => strong.click());
  expect(host.textContent).toContain("ส่งคำสั่งไม่สำเร็จ");
  await act(async () => button("ลองใหม่")!.click());
  expect(send.mock.calls).toEqual([[house.id, "strong"], [house.id, "strong"]]);
  expect(strong.disabled).toBe(true);
  expect(host.textContent).toContain("รอเครื่องยืนยัน");
  expect(host.querySelector(".cc-speed")?.textContent).toBe("42%");

  Object.assign(house.device, { fanMode: "strong", lastSeenTs: seen + 1, fanPct: 100 });
  await render();
  expect(strong.disabled).toBe(false);
  expect(host.querySelector(".cc-speed")?.textContent).toBe("100%");

  house.device.lastSeenTs = seen - 95;
  await render();
  expect(strong.disabled).toBe(true);
  expect(host.textContent).toContain("ออฟไลน์");
  expect(host.textContent).toContain("PM2.5 ค่าล่าสุด");
  expect(host.textContent).toContain("ไม่ทราบความแรง");
});

it("uses only 24-hour PM2.5 samples and leaves missing intervals blank", () => {
  const end = 100000;
  const point = (ts: number, pm25: number | null) => ({ ts, pm25, tempC: null, rh: null, fanPct: null });
  const rows = [point(end - 86401, 90), point(end - 300, 0), point(end - 240, 14), point(end - 60, 43), point(end, null), point(end + 1, 40)];
  expect(pmHistoryWindow(rows, end, 60)).toEqual([
    rows[1], rows[2], point(end - 180, null), rows[3], rows[4],
  ]);
});

it("offers the charger reset only while the charger is in fault, above the detach button", async () => {
  const { demo, house } = fixture();
  const reset = vi.spyOn(demo, "resetFault");
  const show = (mode: string) => act(async () => root.render(h(SheetHost.Provider, { value: { el: host, inline: true, modal: false, focusOnOpen: false } },
    h(Details, { be: demo, house: { ...house, device: { ...house.device, charger: { mode, batteryPct: 74, fault: null } } }, initialTab: "settings", onDetach: vi.fn() }),
  )));

  await show("CHARGING");
  expect(button("รีเซ็ตที่ชาร์จ")).toBeUndefined();

  await show("FAULT");
  const open = button("รีเซ็ตที่ชาร์จ")!;
  expect(open.compareDocumentPosition(button("ถอดพัดลมฟอกอากาศนี้ออกจากบัญชี")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await act(async () => open.click());
  expect(reset).not.toHaveBeenCalled();
  const confirm = [...document.querySelectorAll("button")].find((el) => el.textContent === "ตรวจแล้ว รีเซ็ต")!;
  await act(async () => confirm.click());
  expect(reset).toHaveBeenCalledExactlyOnceWith(house.id);
});
