/**
 * WO #11156 Keith Gate 1 — impact map: every qualification / send-to-check
 * embedder stays wired (ungrouped, one named check each). CI: vitest permanent suite.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function src(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

function mustMatch(rel: string, pattern: RegExp, label: string) {
  expect(src(rel), label).toMatch(pattern);
}

describe("WO #11156 impact: carFields embedders", () => {
  it("createOwnerCar uses carFields then privateOwnerSendToCheckProblems", () => {
    mustMatch("server/rental/owners.ts", /carFields\(/, "createOwnerCar → carFields");
    mustMatch("server/rental/owners.ts", /privateOwnerSendToCheckProblems/, "createOwnerCar gate");
  });

  it("createFleetCar (rental fleet) uses carFields only", () => {
    mustMatch("server/rental/cars.ts", /export async function createFleetCar[\s\S]*carFields/, "createFleetCar → carFields");
  });

  it("updateCar uses carFields and qualificationProblems for listing", () => {
    const cars = src("server/rental/cars.ts");
    expect(cars).toMatch(/export async function updateCar[\s\S]*carFields/);
    expect(cars).toMatch(/qualificationProblems\(next/);
  });
});

describe("WO #11156 impact: qualificationProblems embedders", () => {
  const embedders: Array<[string, string]> = [
    ["runRentalSweep", "server/rental/sweep.ts"],
    ["confirmRental", "server/rental/bookings.ts"],
    ["collectRental", "server/rental/bookings.ts"],
    ["offeredCar", "server/rental/drivers.ts"],
    ["listFleetCarsForDrivers", "server/rental/drivers.ts"],
    ["assignFleetCar", "server/rental/drivers.ts"],
    ["handOverFleetCar", "server/rental/drivers.ts"],
    ["updateCar", "server/rental/cars.ts"],
    ["listAllCars", "server/rental/cars.ts"],
    ["listAvailableCars", "server/rental/cars.ts"],
    ["getListedCar", "server/rental/cars.ts"],
    ["listOwnerCars", "server/rental/owners.ts"],
  ];

  for (const [name, rel] of embedders) {
    it(`${name} calls qualificationProblems`, () => {
      mustMatch(rel, /qualificationProblems/, `${name} embedder`);
    });
  }

  it("private owner listing adds privateOwnerSendToCheckProblems inside qualificationProblems", () => {
    mustMatch("shared/rental.ts", /ownerKind === "private"[\s\S]*privateOwnerSendToCheckProblems/, "qualification private papers");
  });
});

describe("WO #11156 impact: routes and client doors", () => {
  it("POST /api/rent/my-cars routes to createOwnerCar", () => {
    mustMatch("server/rental/routes.ts", /app\.post\("\/api\/rent\/my-cars"[\s\S]*createOwnerCar/, "owner send route");
  });

  it("OwnerCarForm / MyCars: checklist + disabled Send wiring", () => {
    const myCars = src("client/src/components/rental/MyCars.tsx");
    expect(myCars).toMatch(/privateOwnerSendToCheckProblems\(\{ photos, \.\.\.docs \}\)/);
    expect(myCars).toMatch(/data-testid="list-owner-send-problems"/);
    expect(myCars).toMatch(/disabled=\{save\.isPending \|\| !coreFilled \|\| sendProblems\.length > 0\}/);
    expect(myCars).toMatch(/data-testid="button-owner-save-car"/);
  });

  it("RentPage loads listed cars through rental API (server-side qualification)", () => {
    mustMatch("client/src/pages/RentPage.tsx", /\/api\/rent\/cars/, "RentPage browse");
    mustMatch("server/rental/cars.ts", /listAvailableCars[\s\S]*qualificationProblems/, "listAvailableCars gate");
  });

  it("reviewOwnerCar is separate from send-to-check gate (admin paper review)", () => {
    mustMatch("server/rental/owners.ts", /export async function reviewOwnerCar/, "review door");
    expect(src("server/rental/owners.ts")).not.toMatch(/reviewOwnerCar[\s\S]*privateOwnerSendToCheckProblems/);
  });
});