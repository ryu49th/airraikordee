import { describe, expect, it } from "vitest";
import { codeFromQr, codeOf } from "./scan";

describe("claim code from a QR or link", () => {
  it("reads a bare code and a link", () => {
    expect(codeFromQr("ab12cd34")).toBe("AB12-CD34");
    expect(codeFromQr("https://airraikordee.web.app/register?code=AB12-CD34")).toBe("AB12-CD34");
    expect(codeFromQr("hello")).toBeNull();
  });
  it("finds the code in the address, the hash and liff.state", () => {
    expect(codeOf({ search: "?code=ab12cd34", hash: "" })).toBe("AB12-CD34");
    expect(codeOf({ search: "", hash: "#/register?code=AB12-CD34" })).toBe("AB12-CD34");
    expect(codeOf({ search: "?liff.state=%2Fregister%3Fcode%3DAB12-CD34", hash: "" })).toBe("AB12-CD34");
    expect(codeOf({ search: "?x=1", hash: "" })).toBeNull();
  });
});
