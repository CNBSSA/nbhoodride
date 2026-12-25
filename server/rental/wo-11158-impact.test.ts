/**
 * WO #11158 — bounded impact regression per embedder (function/route-bounded reads).
 * Private-owner review only; fleet review is pinned separately (reviewFleetCar route).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

/** Function-bounded slice through the next export (async or sync). */
function fnRegion(source: string, fnName: string): string {
  for (const sig of [`export async function ${fnName}`, `export function ${fnName}`, `async function ${fnName}`]) {
    const i = source.indexOf(sig);
    if (i < 0) continue;
    const rest = source.slice(i + sig.length);
    const nextRel = rest.search(/\nexport (async )?function /);
    return nextRel < 0 ? source.slice(i) : source.slice(i, i + sig.length + nextRel);
  }
  return "";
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
const fleetRoutesTs = read("server/fleet/routes.ts");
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

describe("WO #11158 admin rentals tab embed (AdminDashboard.tsx)", () => {
  it("imports RentalPanel and mounts it only on the rentals tab when rental is enabled", () => {
    const importLine = adminDash.match(/import \{ RentalPanel \} from "@\/components\/admin\/RentalPanel";/)?.[0] ?? "";
    expect(importLine).toBeTruthy();
    const mountAt = adminDash.indexOf('activeTab === "rentals" && flags.rentalEnabled && <RentalPanel');
    expect(mountAt).toBeGreaterThan(-1);
    expect(adminDash.slice(mountAt, mountAt + 120)).toMatch(/<RentalPanel\s*\/>/);
  });
});

describe("WO #11158 MyCars shared RentalPanel imports (MyCars.tsx)", () => {
  it("reuses RentalPanel upload helpers without duplicating owner review UI", () => {
    const importAt = myCars.indexOf('from "@/components/admin/RentalPanel"');
    expect(importAt).toBeGreaterThan(-1);
    expect(myCars.slice(0, importAt + 80)).toMatch(/from "@\/components\/admin\/RentalPanel"/);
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
  it("drivers.offeredCar gates fleet offers on qualificationProblems", () => {
    expect(fnRegion(driversTs, "offeredCar")).toMatch(/qualificationProblems\(car, now\)/);
  });
  it("drivers.listFleetCarsForDrivers skips cars with qualificationProblems", () => {
    expect(fnRegion(driversTs, "listFleetCarsForDrivers")).toMatch(/qualificationProblems\(car, now\)/);
  });
  it("drivers.assignFleetCar refuses when qualificationProblems is non-empty", () => {
    expect(fnRegion(driversTs, "assignFleetCar")).toMatch(/qualificationProblems\(car/);
  });
  it("drivers.handOverFleetCar refuses when qualificationProblems is non-empty", () => {
    expect(fnRegion(driversTs, "handOverFleetCar")).toMatch(/qualificationProblems\(carNow/);
  });
  it("sweep.runRentalSweep hides cars when qualificationProblems is non-empty", () => {
    expect(fnRegion(sweepTs, "runRentalSweep")).toMatch(/qualificationProblems\(car, now\)/);
  });
  it("shared helper ownerCarQualificationBlockersForApprove filters only the pending-review line (no reviewStatus rewrite)", () => {
    const helper = exportFnBody(sharedRental, "ownerCarQualificationBlockersForApprove");
    expect(helper).toMatch(/qualificationProblems\(car, now\)/);
    expect(helper).toMatch(/filter\(\(p\) => p !== OWNER_CAR_PENDING_REVIEW_PROBLEM\)/);
    expect(helper).not.toMatch(/reviewStatus:\s*"approved"/);
  });
});

describe("WO #11158 fleet car review route (separate from private owner review)", () => {
  const fleetRouteStart = fleetRoutesTs.indexOf('app.post("/api/admin/fleets/:id/cars/:carId/review"');
  const fleetHandler = fleetRoutesTs.slice(fleetRouteStart, fleetRoutesTs.indexOf("});", fleetRouteStart) + 3);
  it("POST /api/admin/fleets/:id/cars/:carId/review delegates to reviewFleetCar only", () => {
    expect(fleetHandler).toMatch(/gate, isAdminOrSessionAuth/);
    expect(fleetHandler).toMatch(/reviewFleetCar\(String\(req\.params\.id\), String\(req\.params\.carId\)/);
  });
  it("reviewFleetCar uses fleetCarProblems, not ownerCarQualificationBlockersForApprove", () => {
    const body = exportFnBody(fleetCarsTs, "reviewFleetCar");
    expect(body).toMatch(/fleetCarProblems\(next, now\)/);
    expect(body).not.toMatch(/ownerCarQualificationBlockersForApprove/);
  });
});