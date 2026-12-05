// @vitest-environment happy-dom
import html from "../../index.html?raw";
import { describe, expect, it } from "vitest";

const script = html.match(/<script id="app-error">([\s\S]*?)<\/script>/)![1];

describe("start-up error screen", () => {
  it("replaces the app with one friendly screen and keeps the raw text folded", () => {
    new Function(script)();
    window.showAppError!(new Error("TypeError: x is undefined"));
    window.showAppError!(new Error("second"));
    const screens = document.querySelectorAll("#app-error-note");
    expect(screens).toHaveLength(1);
    expect(screens[0].querySelector("h1")!.textContent).toBe("ขออภัย มีบางอย่างผิดพลาด");
    expect(screens[0].querySelector("details")!.open).toBe(false);
    expect(screens[0].querySelector("pre")!.textContent).toContain("x is undefined");
    expect([...screens[0].querySelectorAll("button")].map((b) => b.textContent)).toEqual(["โหลดใหม่", "คัดลอก"]);
  });

  it("ignores a failed request once the app is on screen", () => {
    document.body.innerHTML = '<div id="root"><p>app</p></div>';
    new Function(script)();
    window.dispatchEvent(new Event("unhandledrejection"));
    expect(document.getElementById("app-error-note")).toBeNull();
  });
});
