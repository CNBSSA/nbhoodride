/**
 * WO #11158 — reviewOwnerCar embedder tests (function boundary).
 * Route: POST /api/admin/rental/cars/:id/review → reviewOwnerCar (owners.ts).
 * UI: OwnerCarReview in RentalPanel.tsx uses ownerCarReviewApproveWords on the response.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ownerCarQualificationBlockersForApprove, OWNER_CAR_PENDING_REVIEW_PROBLEM } from "@shared/rental";

const ownersSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "owners.ts"), "utf8");

describe("reviewOwnerCar approve guard (owners.ts entry path)", () => {
  it("loads existing car and refuses approve while ownerCarQualificationBlockersForApprove is non-empty", () => {
    expect(ownersSource).toMatch(/ownerCarQualificationBlockersForApprove\(existing, now\)/);
    expect(ownersSource).toMatch(/This car cannot be listed yet\./);
  });
});

describe("reviewOwnerCar approve guard (ownerCarQualificationBlockersForApprove)", () => {
  it("refuses approve-shaped blockers that include every missing paper line", () => {
    const blockers = ownerCarQualificationBlockersForApprove({ ownerKind: "private", reviewStatus: "pending" }, new Date());
    expect(blockers.length).toBeGreaterThan(0);
    expect(blockers).not.toContain(OWNER_CAR_PENDING_REVIEW_PROBLEM);
    for (const name of ["registration card", "insurance card", "inspection certificate", "proof of ownership"]) {
      expect(blockers.some((p) => p.includes(name))).toBe(true);
    }
  });

  it("matches RentalError listing neighbour message shape via owners.updateCar pattern", () => {
    // updateCar throws RentalError("This car cannot be listed yet.", 409, problems) — same blockers list.
    const blockers = ownerCarQualificationBlockersForApprove(
      { ownerKind: "private", reviewStatus: "pending", registrationDocUrl: "/r" },
      new Date(),
    );
    expect(blockers.some((p) => /insurance card/.test(p))).toBe(true);
    expect(blockers.some((p) => /registration card/.test(p))).toBe(false);
  });
});