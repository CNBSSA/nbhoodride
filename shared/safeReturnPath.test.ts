import { describe, it, expect } from "vitest";
import { safeInAppPath } from "./safeReturnPath";

describe("safeInAppPath (Work #11375: /card-setup?return=)", () => {
  it("keeps a path inside the app, with its query and hash", () => {
    expect(safeInAppPath("/rent")).toBe("/rent");
    expect(safeInAppPath("/rent?from=2027-01-02&to=2027-01-04&tab=mine")).toBe("/rent?from=2027-01-02&to=2027-01-04&tab=mine");
    expect(safeInAppPath("/profile#fleet-car")).toBe("/profile#fleet-car");
  });
  it("refuses another site however it is written", () => {
    for (const bad of [
      "//attacker.example", "/\\attacker.example", "/\\/attacker.example", "\\\\attacker.example",
      "https://attacker.example", "javascript:alert(1)", "/\tattacker.example", "/\n/attacker.example",
      "/rent\\..\\..\\attacker.example", "attacker.example", "",
    ]) expect(safeInAppPath(bad), JSON.stringify(bad)).toBe("/");
  });
  it("refuses nothing, a non-string and an over-long value", () => {
    expect(safeInAppPath(null)).toBe("/");
    expect(safeInAppPath(undefined)).toBe("/");
    expect(safeInAppPath("/" + "a".repeat(600))).toBe("/");
  });
  it("uses the fallback it is given", () => {
    expect(safeInAppPath("//x", "/profile")).toBe("/profile");
  });
});
