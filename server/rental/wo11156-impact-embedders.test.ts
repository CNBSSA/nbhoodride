/**
 * WO #11156 Keith Gate 1 — impact map: every qualification / send-to-check
 * embedder stays wired (function-scoped bodies, one named check each). CI: vitest permanent suite.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function src(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

/** Slice one function body starting at its signature (stops at the next top-level export). */
function fnBody(rel: string, signature: string): string {
  const text = src(rel);
  const start = text.indexOf(signature);
  expect(start, `${signature} in ${rel}`).toBeGreaterThanOrEqual(0);
  const tail = text.slice(start);
  const rest = tail.slice(signature.length);
  const next = rest.search(/\nexport (async )?function /);
  return next < 0 ? tail : tail.slice(0, signature.length + next);
}

describe("WO #11156 impact: carFields embedders", () => {
  it("createOwnerCar uses carFields then privateOwnerSendToCheckProblems", () => {
    const body = fnBody("server/rental/owners.ts", "export async function createOwnerCar");
    expect(body).toMatch(/await carFields\(/);
    expect(body).toMatch(/privateOwnerSendToCheckProblems/);
  });

  it("createFleetCar (rental fleet) uses carFields only", () => {
    const body = fnBody("server/rental/cars.ts", "export async function createFleetCar");
    expect(body).toMatch(/await carFields\(/);
    expect(body).not.toMatch(/privateOwnerSendToCheckProblems/);
  });

  it("updateCar uses carFields and qualificationProblems for listing", () => {
    const body = fnBody("server/rental/cars.ts", "export async function updateCar");
    expect(body).toMatch(/await carFields\(/);
    expect(body).toMatch(/qualificationProblems\(next/);
  });
});

describe("WO #11156 impact: qualificationProblems embedders", () => {
  const scoped: Array<[string, string, string]> = [
    ["runRentalSweep", "server/rental/sweep.ts", "export async function runRentalSweep"],
    ["confirmRental", "server/rental/bookings.ts", "export async function confirmRental"],
    ["collectRental", "server/rental/bookings.ts", "export async function collectRental"],
    ["offeredCar", "server/rental/drivers.ts", "async function offeredCar"],
    ["listFleetCarsForDrivers", "server/rental/drivers.ts", "export async function listFleetCarsForDrivers"],
    ["assignFleetCar", "server/rental/drivers.ts", "export async function assignFleetCar"],
    ["handOverFleetCar", "server/rental/drivers.ts", "export async function handOverFleetCar"],
    ["updateCar", "server/rental/cars.ts", "export async function updateCar"],
    ["listAllCars", "server/rental/cars.ts", "export async function listAllCars"],
    ["listAvailableCars", "server/rental/cars.ts", "export async function listAvailableCars"],
    ["getListedCar", "server/rental/cars.ts", "export async function getListedCar"],
    ["listOwnerCars", "server/rental/owners.ts", "export async function listOwnerCars"],
  ];

  for (const [name, rel, sig] of scoped) {
    it(`${name} calls qualificationProblems inside its own function`, () => {
      const body = fnBody(rel, sig);
      expect(body, `${name} embedder`).toMatch(/qualificationProblems/);
    });
  }

  it("private owner listing adds privateOwnerSendToCheckProblems inside qualificationProblems only", () => {
    const qualFn = fnBody("shared/rental.ts", "export function qualificationProblems");
    expect(qualFn).toMatch(/ownerKind === "private"/);
    expect(qualFn).toMatch(/privateOwnerSendToCheckProblems/);
    const sendFn = fnBody("shared/rental.ts", "export function privateOwnerSendToCheckProblems");
    expect(sendFn).not.toMatch(/qualificationProblems/);
  });
});

describe("WO #11156 impact: routes and client doors", () => {
  it("POST /api/rent/my-cars routes to createOwnerCar", () => {
    const routes = src("server/rental/routes.ts");
    const post = routes.match(/app\.post\("\/api\/rent\/my-cars"[\s\S]*?\n {2}\}\);/)?.[0] ?? "";
    expect(post).toMatch(/createOwnerCar/);
  });

  it("reviewOwnerCar is separate from send-to-check gate (admin paper review)", () => {
    const body = fnBody("server/rental/owners.ts", "export async function reviewOwnerCar");
    expect(body).not.toMatch(/privateOwnerSendToCheckProblems/);
  });

  it("listAvailableCars gate stays in listAvailableCars, not listAllCars only", () => {
    expect(fnBody("server/rental/cars.ts", "export async function listAvailableCars")).toMatch(/qualificationProblems\(car/);
    expect(fnBody("server/rental/cars.ts", "export async function listAllCars")).toMatch(/qualificationProblems\(c/);
  });

  it("RentPage browse uses server list that already filters qualificationProblems", () => {
    const rentPage = src("client/src/pages/RentPage.tsx");
    expect(rentPage).toMatch(/\/api\/rent\/cars/);
    expect(fnBody("server/rental/cars.ts", "export async function listAvailableCars")).toMatch(/qualificationProblems/);
  });
});