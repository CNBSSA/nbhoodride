/**
 * WO #11156 — Owner send checklist matches server gate; Send stays disabled until clear.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MIN_PHOTOS, privateOwnerSendToCheckProblems } from "@shared/rental";

const myCarsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "MyCars.tsx");

describe("OwnerCarForm send checklist (WO #11156)", () => {
  const papers = {
    registrationDocUrl: "/r",
    insuranceDocUrl: "/i",
    inspectionDocUrl: "/in",
    ownershipDocUrl: "/o",
  };

  it("five gaps when no photos and no papers; Send would stay disabled", () => {
    const problems = privateOwnerSendToCheckProblems({ photos: [] });
    expect(problems.length).toBe(5);
    const coreFilled = true;
    const disabled = !coreFilled || problems.length > 0;
    expect(disabled).toBe(true);
  });

  it("clears when four distinct photos and four papers are present", () => {
    const photos = ["/a", "/b", "/c", "/d"];
    expect(privateOwnerSendToCheckProblems({ photos, ...papers })).toEqual([]);
    const disabled = !true || privateOwnerSendToCheckProblems({ photos, ...papers }).length > 0;
    expect(disabled).toBe(false);
    expect(photos.length).toBeGreaterThanOrEqual(MIN_PHOTOS);
  });

  it("MyCars.tsx wires the same helper into list + disabled button", () => {
    const src = readFileSync(myCarsPath, "utf8");
    expect(src).toContain("privateOwnerSendToCheckProblems({ photos, ...docs })");
    expect(src).toContain('data-testid="list-owner-send-problems"');
    expect(src).toContain("sendProblems.length > 0");
    expect(src).toContain('data-testid="button-owner-save-car"');
  });
});