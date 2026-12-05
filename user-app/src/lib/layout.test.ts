import { describe, expect, it } from "vitest";
import { visiblePanel } from "./layout";

describe("dashboard panel", () => {
  it("opens history by default only in the split layout", () => {
    expect(visiblePanel(true, undefined)).toBe("details");
    expect(visiblePanel(false, undefined)).toBeNull();
  });

  it("keeps explicit selections and dismissals when the layout changes", () => {
    for (const wide of [true, false]) {
      expect(visiblePanel(wide, "details")).toBe("details");
      expect(visiblePanel(wide, "members")).toBe("members");
      expect(visiblePanel(wide, null)).toBeNull();
    }
  });
});
