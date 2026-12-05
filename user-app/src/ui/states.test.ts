import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErrorNote, invalidProps } from "./ErrorNote";
import { ActionToast, LoadState, OfflineBanner, SectionError } from "./states";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const noop = () => {};

describe("error surfaces", () => {
  it("field error links to its input and has no red box", () => {
    const out = html(createElement(ErrorNote, { id: "e1", text: "รหัสต้องมี 8 ตัว" }));
    expect(out).toContain('id="e1"');
    expect(out).toContain('role="alert"');
    expect(out).not.toContain("border-danger");
    expect(invalidProps("e1", true)).toEqual({ "aria-invalid": true, "aria-describedby": "e1" });
    expect(invalidProps("e1", false)).toEqual({});
  });
  it("section error is one line and a retry button, as an alert", () => {
    const out = html(createElement(SectionError, { text: "โหลดประวัติฝุ่นไม่ได้", onRetry: noop }));
    expect(out).toContain('role="alert"');
    expect(out).toContain("โหลดประวัติฝุ่นไม่ได้");
    expect(out).toContain("ลองใหม่");
  });
  it("toast says what failed and offers retry", () => {
    const out = html(createElement(ActionToast, { text: "ส่งคำสั่งไม่สำเร็จ", onRetry: noop }));
    expect(out).toContain("ส่งคำสั่งไม่สำเร็จ");
    expect(out).toContain("ลองใหม่");
  });
  it("offline banner is a status and renders nothing while online", () => {
    expect(html(createElement(OfflineBanner, { show: false }))).toBe("");
    expect(html(createElement(OfflineBanner, { show: true }))).toContain('role="status"');
  });
});

describe("LoadState", () => {
  const base = { label: "กำลังโหลด", errorText: "โหลดไม่ได้", onRetry: noop };
  it("shows no indicator in the first render of a wait", () => {
    const out = html(createElement(LoadState, { ...base, loading: true, failed: false, hasData: false }));
    expect(out).toContain('aria-busy="true"');
    expect(out).not.toContain("กำลังโหลด<");
  });
  it("maps a failure with no data to the section error", () => {
    const out = html(createElement(LoadState, { ...base, loading: false, failed: true, hasData: false }));
    expect(out).toContain("โหลดไม่ได้");
  });
  it("keeps the data and adds a stale note when a refresh fails", () => {
    const out = html(createElement(LoadState, { ...base, loading: false, failed: true, hasData: true, age: "3 นาทีก่อน" }, createElement("p", null, "ข้อมูลเดิม")));
    expect(out).toContain("ข้อมูลเดิม");
    expect(out).toContain("ข้อมูลจาก3 นาทีก่อน");
    expect(out).not.toContain('role="alert"');
  });
});
