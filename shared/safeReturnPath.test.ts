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
  it("refuses a path that only becomes another site once its dot segments are resolved", () => {
    for (const bad of [
      "/.//attacker.example", "/foo/..//attacker.example", "/..//attacker.example", "/a/.././/attacker.example",
      "/././/attacker.example", "/%2e//attacker.example", "/a/%2e%2e//attacker.example", "/.//attacker.example?x=1#y",
    ]) expect(safeInAppPath(bad), JSON.stringify(bad)).toBe("/");
  });
  it("never answers with anything a browser would read as another site", () => {
    const parts = ["", ".", "..", "a", "%2e", "%2e%2e", "attacker.example", "%2f", "%5c"];
    for (const a of parts) for (const b of parts) for (const c of parts) for (const d of parts) {
      const out = safeInAppPath(`/${a}/${b}/${c}/${d}`);
      expect(out.startsWith("/") && !out.startsWith("//"), `/${a}/${b}/${c}/${d} -> ${out}`).toBe(true);
      expect(new URL(out, "https://pgride.example").origin).toBe("https://pgride.example");
    }
  });
  it("still resolves harmless dot segments inside the app", () => {
    expect(safeInAppPath("/rent/../profile")).toBe("/profile");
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
