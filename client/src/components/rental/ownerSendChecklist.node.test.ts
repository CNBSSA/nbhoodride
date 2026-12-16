/**
 * WO #11156 — OwnerCarForm send checklist matches server gate; Send stays disabled until clear.
 * Behavioural wiring (same booleans/strings as OwnerCarForm in MyCars.tsx).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MIN_PHOTOS, privateOwnerSendToCheckProblems } from "@shared/rental";

const myCarsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "MyCars.tsx");

/** Mirrors OwnerCarForm: disabled when pending, core empty, or sendProblems present. */
function ownerSendDisabled(coreFilled: boolean, sendProblems: string[], savePending = false) {
  return savePending || !coreFilled || sendProblems.length > 0;
}

/** Mirrors checklist render: list shown only when sendProblems.length > 0. */
function checklistItems(sendProblems: string[]) {
  return sendProblems.length > 0 ? sendProblems : null;
}

describe("OwnerCarForm send checklist (WO #11156)", () => {
  const papers = {
    registrationDocUrl: "/r",
    insuranceDocUrl: "/i",
    inspectionDocUrl: "/in",
    ownershipDocUrl: "/o",
  };

  it("five checklist gaps when no photos and no papers; Send disabled", () => {
    const problems = privateOwnerSendToCheckProblems({ photos: [] });
    expect(problems.length).toBe(5);
    expect(checklistItems(problems)).toEqual(problems);
    expect(ownerSendDisabled(true, problems)).toBe(true);
    expect(problems.some((p) => /registration card/.test(p))).toBe(true);
    expect(problems.some((p) => /insurance card/.test(p))).toBe(true);
    expect(problems.some((p) => /inspection certificate/.test(p))).toBe(true);
    expect(problems.some((p) => /proof of ownership/.test(p))).toBe(true);
    expect(problems.some((p) => /At least 4 photos/.test(p))).toBe(true);
  });

  it("Send disabled when core fields empty even if photos and papers complete", () => {
    const photos = ["/a", "/b", "/c", "/d"];
    const problems = privateOwnerSendToCheckProblems({ photos, ...papers });
    expect(problems).toEqual([]);
    expect(ownerSendDisabled(false, problems)).toBe(true);
    expect(checklistItems(problems)).toBeNull();
  });

  it("Send enabled when core filled and gate clear; not while pending", () => {
    const photos = ["/a", "/b", "/c", "/d"];
    const problems = privateOwnerSendToCheckProblems({ photos, ...papers });
    expect(ownerSendDisabled(true, problems, false)).toBe(false);
    expect(ownerSendDisabled(true, problems, true)).toBe(true);
    expect(photos.length).toBeGreaterThanOrEqual(MIN_PHOTOS);
  });

  it("partial photos: checklist names threshold only; Send disabled", () => {
    const problems = privateOwnerSendToCheckProblems({ photos: ["/a", "/b"], ...papers });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/At least 4 photos/);
    expect(ownerSendDisabled(true, problems)).toBe(true);
  });

  it("MyCars.tsx wires helper, checklist testid, and disabled expression on Send", () => {
    const src = readFileSync(myCarsPath, "utf8");
    const start = src.indexOf("function OwnerCarForm");
    expect(start).toBeGreaterThanOrEqual(0);
    const formBlock = src.slice(start);
    expect(formBlock).toContain("privateOwnerSendToCheckProblems({ photos, ...docs })");
    expect(formBlock).toContain('data-testid="list-owner-send-problems"');
    expect(formBlock).toContain("sendProblems.length > 0");
    expect(formBlock).toContain('data-testid="button-owner-save-car"');
    expect(formBlock).toContain("disabled={save.isPending || !coreFilled || sendProblems.length > 0}");
  });
});