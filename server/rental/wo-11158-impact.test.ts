/**
 * WO #11158 — bounded impact regression per embedder (function/route-bounded reads).
 * Fleet reviewFleetCar and POST /api/admin/fleets/:id/cars/:carId/review are out of scope.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

/** Function-bounded slice through the next export (skips return-type braces). */
function fnRegion(source: string, fnName: string): string {
  const sig = `export async function ${fnName}`;
  const i = source.indexOf(sig);
  if (i < 0) return "";
  const next = source.indexOf("export async function", i + sig.length);
  return next < 0 ? source.slice(i) : source.slice(i, next);
}

function exportFnBody(source: string, fnName: string): string {
  const region = fnRegion(source, fnName);
  const open = region.indexOf(") {");
  if (open < 0) return region;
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

const ownersTs = read("server/rental/owners.ts");
const routesTs = read("server/rental/routes.ts");
const carsTs = read("server/rental/cars.ts");
const bookingsTs = read("server/rental/bookings.ts");
const driversTs = read("server/rental/drivers.ts");
const sweepTs = read("server/rental/sweep.ts");
const fleetCarsTs = read("server/fleet/cars.ts");
const rentalPanel = read("client/src/components/admin/RentalPanel.tsx");
const adminDash = read("client/src/pages/AdminDashboard.tsx");
const myCars = read("client/src/components/rental/MyCars.tsx");
const sharedRental = read("shared/rental.ts");

describe("WO #11158 reviewOwnerCar embedder (owners.ts)", () => {
  const body = exportFnBody(ownersTs, "reviewOwnerCar");
  it("refuses approve via ownerCarQualificationBlockersForApprove before any write", () => {
    expect(body).toMatch(/ownerCarQualificationBlockersForApprove\(existing, now\)/);
    expect(body).toMatch(/This car cannot be listed yet\./);
    expect(body.indexOf("ownerCarQualificationBlockersForApprove")).toBeLessThan(body.indexOf("db.update"));
  });
  it("returns problems and ownerCanListNow from qualificationProblems after update", () => {
    expect(body).toMatch(/qualificationProblems\(car, now\)/);
    expect(body).toMatch(/ownerCanListNow/);
  });
});

describe("WO #11158 POST /api/admin/rental/cars/:id/review route handler", () => {
  const block = routesTs.slice(routesTs.indexOf('app.post("/api/admin/rental/cars/:id/review"'));
  const end = block.indexOf("});", block.indexOf("reviewOwnerCar"));
  const handler = block.slice(0, end + 3);
  it("is gated and delegates to reviewOwnerCar only", () => {
    expect(handler).toMatch(/gate, isAdminOrSessionAuth/);
    expect(handler).toMatch(/reviewOwnerCar\(String\(req\.params\.id\)/);
  });
});

describe("WO #11158 OwnerCarReview UI wiring (RentalPanel.tsx)", () => {
  const block = rentalPanel.slice(rentalPanel.indexOf("function OwnerCarReview"), rentalPanel.indexOf("export function RentalPanel"));
  it("uses ownerCarReviewApproveWords for approved toasts (truthful listing claim)", () => {
    expect(block).toMatch(/ownerCarReviewApproveWords\(\{ ownerCanListNow: c\.ownerCanListNow, problems: c\.problems \}\)/);
    expect(block).not.toMatch(/description: "The owner can list it now\."/);
    expect(block).toMatch(/data-testid=\{`button-approve-owner-car-\$\{carId\}`\}/);
    expect(block).toMatch(/data-testid=\{`button-sendback-owner-car-\$\{carId\}`\}/);
  });
  it("embeds OwnerCarReview only for private pending cars inside FleetCars", () => {
    expect(rentalPanel).toMatch(/car\.ownerKind === "private" && car\.reviewStatus === "pending" && <OwnerCarReview/);
  });
});

describe("WO #11158 admin rentals tab embed", () => {
  it("mounts RentalPanel on the rentals tab when rental is enabled", () => {
    expect(adminDash).toMatch(/import \{ RentalPanel \} from "@\/components\/admin\/RentalPanel"/);
    expect(adminDash).toMatch(/activeTab === "rentals" && flags\.rentalEnabled && <RentalPanel/);
  });
});

describe("WO #11158 MyCars shared RentalPanel imports", () => {
  it("reuses RentalPanel upload helpers without duplicating owner review UI", () => {
    expect(myCars).toMatch(/from "@\/components\/admin\/RentalPanel"/);
    expect(myCars).not.toMatch(/OwnerCarReview/);
    expect(myCars).not.toMatch(/ownerCarReviewApproveWords/);
  });
});

describe("WO #11158 qualificationProblems callers (rental module)", () => {
  it("cars.updateCar blocks listing with problems", () => {
    expect(fnRegion(carsTs, "updateCar")).toMatch(/qualificationProblems\(next, now\)/);
  });
  it("cars.listAllCars and listAvailableCars and getListedCar filter on problems", () => {
    expect(fnRegion(carsTs, "listAllCars")).toMatch(/qualificationProblems\(c, now\)/);
    expect(fnRegion(carsTs, "listAvailableCars")).toMatch(/qualificationProblems\(car, now\)/);
    expect(fnRegion(carsTs, "getListedCar")).toMatch(/qualificationProblems\(car, now\)/);
  });
  it("owners.listOwnerCars and reviewOwnerCar use shared qualification rules", () => {
    expect(fnRegion(ownersTs, "listOwnerCars")).toMatch(/qualificationProblems\(c, now\)/);
    expect(fnRegion(ownersTs, "reviewOwnerCar")).toMatch(/qualificationProblems\(car, now\)/);
  });
  it("bookings.confirmRental and collectRental refuse gaps from qualificationProblems", () => {
    expect(fnRegion(bookingsTs, "confirmRental")).toMatch(/qualificationProblems\(car/);
    expect(fnRegion(bookingsTs, "collectRental")).toMatch(/qualificationProblems\(carNow/);
  });
  it("drivers fleet paths still gate on qualificationProblems", () => {
    expect(driversTs).toMatch(/qualificationProblems\(car, now\)/);
    expect(driversTs).toMatch(/qualificationProblems\(carNow/);
  });
  it("sweep.runRentalSweep hides cars when qualificationProblems is non-empty", () => {
    expect(fnRegion(sweepTs, "runRentalSweep")).toMatch(/qualificationProblems\(car, now\)/);
  });
  it("shared helper ownerCarQualificationBlockersForApprove filters only the pending-review line", () => {
    expect(sharedRental).toMatch(/ownerCarQualificationBlockersForApprove/);
    expect(sharedRental).toMatch(/reviewStatus: "approved"/);
    expect(sharedRental).toMatch(/filter\(\(p\) => p !== OWNER_CAR_PENDING_REVIEW_PROBLEM\)/);
  });
});

describe("WO #11158 fleet reviewFleetCar unchanged (no private-owner bypass)", () => {
  it("fleet car review does not import ownerCarQualificationBlockersForApprove", () => {
    expect(fleetCarsTs).not.toMatch(/ownerCarQualificationBlockersForApprove/);
    expect(fleetCarsTs).toMatch(/export async function reviewFleetCar/);
    expect(fleetCarsTs).toMatch(/fleetCarProblems/);
  });
});