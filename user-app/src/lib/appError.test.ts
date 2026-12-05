// @vitest-environment happy-dom
import html from "../../index.html?raw";
import { describe, expect, it } from "vitest";

const script = html.match(/<script id="app-error">([\s\S]*?)<\/script>/)![1];

describe("start-up error card", () => {
  it("shows one friendly card with the raw text folded away", () => {
    new Function(script)();
    window.showAppError!(new Error("TypeError: x is undefined"));
    window.showAppError!(new Error("second"));
    const cards = document.querySelectorAll("#app-error-note");
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelector("p")!.textContent).toBe("ขออภัย มีบางอย่างผิดพลาด");
    expect(cards[0].querySelector("details")!.textContent).toContain("x is undefined");
    expect(cards[0].querySelector("details")!.open).toBe(false);
    cards[0].querySelectorAll("button")[1].click();
    expect(document.getElementById("app-error-note")).toBeNull();
  });
});
