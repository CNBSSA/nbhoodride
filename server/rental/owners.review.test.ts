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

const ownersPath = join(dirname(fileURLToPath(import.meta.url)), "owners.ts");
const ownersSource = readFileSync(ownersPath, "utf8");

function reviewOwnerCarBody(): string {
  const sig = "export async function reviewOwnerCar";
  const i = ownersSource.indexOf(sig);
  const rest = ownersSource.slice(i + sig.length);
  const next = rest.search(/\nexport async function /);
  const region = next < 0 ? ownersSource.slice(i) : ownersSource.slice(i, i + sig.length + next);
  const open = region.indexOf(") {");
  const bodyStart = region.indexOf("{", open);
  let depth = 0;
  for (let j = bodyStart; j < region.length; j++) {
    if (region[j] === "{") depth++;
    else if (region[j] === "}") {
      depth--;
      if (depth === 0) return region.slice(bodyStart, j + 1);
    }
  }
  return region;
}

describe("reviewOwnerCar approve guard (owners.ts reviewOwnerCar only)", () => {
  const body = reviewOwnerCarBody();
  it("refuses approve via ownerCarQualificationBlockersForApprove before any write", () => {
    expect(body).toMatch(/ownerCarQualificationBlockersForApprove\(existing, now\)/);
    expect(body).toMatch(/This car cannot be listed yet\./);
    expect(body.indexOf("ownerCarQualificationBlockersForApprove")).toBeLessThan(body.indexOf("db.update"));
  });
  it("clears hiddenReason on approve without changing status in the update (send-back path unchanged)", () => {
    expect(body).toMatch(
      /\.\.\.\(decision === "rejected"\s*\?\s*\{ status: "hidden", hiddenReason: `Sent back by PG Ride: \$\{note\}` \}\s*:\s*\{ hiddenReason: null \}\)/,
    );
  });
});

describe("reviewOwnerCar approve guard (ownerCarQualificationBlockersForApprove)", () => {
  it("refuses approve-shaped blockers that include every missing paper line", () => {
    const inAYear = new Date("2027-09-27T00:00:00Z");
    const blockers = ownerCarQualificationBlockersForApprove({
      ownerKind: "private", reviewStatus: "pending", year: 2022, seats: 5, licensePlate: "3AB1234", vin: "1HGCM82633A004352",
      photos: ["/a", "/b", "/c", "/d"], dailyPrice: "49.00", deposit: "200.00",
      pickupLocation: { lat: 38.9, lng: -76.8, address: "PG Ride lot, Largo, MD" },
      inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
      registrationDocUrl: null, insuranceDocUrl: null, inspectionDocUrl: null, ownershipDocUrl: null,
    }, new Date("2026-09-27T12:00:00Z"));
    expect(blockers).not.toContain(OWNER_CAR_PENDING_REVIEW_PROBLEM);
    expect(blockers).toContain("A photo of the registration card is missing.");
    expect(blockers).toContain("A photo of the insurance card is missing.");
    expect(blockers).toContain("A photo of the inspection certificate is missing.");
    expect(blockers).toContain("A photo of the proof of ownership or the owner's permission is missing.");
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

  it("rejected but otherwise complete refuses approve with the send-back line only", () => {
    const inAYear = new Date("2027-09-27T00:00:00Z");
    const blockers = ownerCarQualificationBlockersForApprove({
      ...{
        ownerKind: "private", year: 2022, seats: 5, licensePlate: "3AB1234", vin: "1HGCM82633A004352",
        photos: ["/a", "/b", "/c", "/d"], dailyPrice: "49.00", deposit: "200.00",
        pickupLocation: { lat: 38.9, lng: -76.8, address: "PG Ride lot, Largo, MD" },
        inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
        registrationDocUrl: "/r", insuranceDocUrl: "/i", inspectionDocUrl: "/s", ownershipDocUrl: "/o",
      },
      reviewStatus: "rejected",
    }, new Date("2026-09-27T12:00:00Z"));
    expect(blockers).toEqual(["PG Ride could not accept the papers; see the note, fix them and send again."]);
  });
});