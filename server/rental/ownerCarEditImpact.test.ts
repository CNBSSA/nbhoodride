/**
 * WO #11157 impact map — function-scoped embedder checks (funnel #836 verdict
 * 7757950037). Integration behaviour lives in journey 59; these pin pure rules
 * and per-function wiring. No production data is written.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { qualificationProblems, quoteRental, REVIEWED_FIELDS, settleReturn } from "@shared/rental";
import { extractExportFunctionBody } from "./impactExtract";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");
const fnBody = (rel: string, name: string) => extractExportFunctionBody(read(rel), name);

const now = new Date("2026-06-15T12:00:00.000Z");
const completePrivate = {
  ownerKind: "private" as const,
  reviewStatus: "pending",
  year: now.getUTCFullYear() - 4,
  seats: 5,
  licensePlate: "WO11157",
  vin: "1NXBR32E36Z000157",
  photos: ["/a", "/b", "/c", "/d"],
  dailyPrice: "55.55",
  deposit: "250.00",
  extraMileFee: "0.40",
  lateHourFee: "15.00",
  pickupLocation: { lat: 38.9, lng: -76.7, address: "14 Oak St" },
  inspectionExpires: new Date("2027-01-01"),
  registrationExpires: new Date("2027-01-01"),
  insuranceExpires: new Date("2027-01-01"),
  registrationDocUrl: "/r",
  insuranceDocUrl: "/i",
  inspectionDocUrl: "/s",
  ownershipDocUrl: "/o",
};

describe("impact: createOwnerCar (owners.ts)", () => {
  it("createOwnerCar pages ops and starts pending/hidden", () => {
    const body = fnBody("server/rental/owners.ts", "createOwnerCar");
    expect(body).toMatch(/reviewStatus:\s*"pending"/);
    expect(body).toMatch(/ownerKind:\s*"private"/);
    expect(body).toMatch(/A private car to check/);
  });
  it("createOwnerCar parses the body through carFields", () => {
    const body = fnBody("server/rental/owners.ts", "createOwnerCar");
    expect(body).toMatch(/await carFields\(body, ownerId/);
  });
});

describe("impact: createFleetCar (cars.ts)", () => {
  it("createFleetCar is fleet and does not set private review pending inside its own body", () => {
    const body = fnBody("server/rental/cars.ts", "createFleetCar");
    expect(body).toMatch(/ownerKind:\s*"fleet"/);
    expect(body).not.toMatch(/reviewStatus:\s*"pending"/);
  });
  it("createFleetCar parses the body through carFields", () => {
    const body = fnBody("server/rental/cars.ts", "createFleetCar");
    expect(body).toMatch(/await carFields\(body, actorId\)/);
  });
});

describe("impact: carFields (cars.ts)", () => {
  it("carFields verifies store paths and money fields", () => {
    const body = fnBody("server/rental/cars.ts", "carFields");
    expect(body).toMatch(/verifiedStorePath/);
    expect(body).toMatch(/depositProblem/);
    expect(body).toMatch(/what: "car photo"/);
  });
});

describe("impact: updateCar (cars.ts)", () => {
  it("updateCar scopes private owner with opts.ownerId", () => {
    const body = fnBody("server/rental/cars.ts", "updateCar");
    expect(body).toMatch(/opts\.ownerId && \(car\.ownerKind !== "private" \|\| car\.ownerUserId !== opts\.ownerId\)/);
  });
  it("updateCar sets reviewStatus pending when owner changes reviewed fields", () => {
    const body = fnBody("server/rental/cars.ts", "updateCar");
    expect(body).toMatch(/REVIEWED_FIELDS\.some/);
    expect(body).toMatch(/fields\.reviewStatus\s*=\s*"pending"/);
    expect(body).toMatch(/eq\(rentalBookings\.status, "collected"\)/);
  });
  it("updateCar merges patches through carFields", () => {
    const body = fnBody("server/rental/cars.ts", "updateCar");
    expect(body).toMatch(/await carFields\(body, actorId, car/);
  });
});

describe("impact: updateFleetCar (cars.ts)", () => {
  it("updateFleetCar delegates to updateCar without ownerId", () => {
    const body = fnBody("server/rental/cars.ts", "updateFleetCar");
    expect(body).toMatch(/return updateCar\(carId, body, actorId, \{\}, now\)/);
  });
});

describe("impact: updateOwnerCar (owners.ts)", () => {
  it("updateOwnerCar routes through updateCar with ownerId and payout gate for listing", () => {
    const body = fnBody("server/rental/owners.ts", "updateOwnerCar");
    expect(body).toMatch(/updateCar\(carId, body, ownerId, \{ ownerId \}\)/);
    expect(body).toMatch(/body\?\.status === "listed" && !\(await getOwnerPayout/);
  });
});

describe("impact: listAllCars (cars.ts)", () => {
  it("listAllCars attaches qualificationProblems inside its own body", () => {
    const body = fnBody("server/rental/cars.ts", "listAllCars");
    expect(body).toMatch(/problems: qualificationProblems\(c, now\)/);
  });
});

describe("impact: getListedCar (cars.ts)", () => {
  it("getListedCar refuses unqualified cars inside its own body", () => {
    const body = fnBody("server/rental/cars.ts", "getListedCar");
    expect(body).toMatch(/qualificationProblems\(car, now\)\.length/);
  });
});

describe("impact: listAvailableCars (cars.ts)", () => {
  it("listAvailableCars gates on qualificationProblems inside its own body", () => {
    const body = fnBody("server/rental/cars.ts", "listAvailableCars");
    expect(body).toMatch(/qualificationProblems\(car, now\)\.length\)/);
  });
});

describe("impact: listOwnerCars (owners.ts)", () => {
  it("listOwnerCars attaches qualificationProblems inside its own body", () => {
    const body = fnBody("server/rental/owners.ts", "listOwnerCars");
    expect(body).toMatch(/problems: qualificationProblems\(c, now\)/);
  });
});

describe("impact: GET /api/rent/my-cars (routes.ts → listOwnerCars)", () => {
  it("GET bundles listOwnerCars for the desk", () => {
    const routes = read("server/rental/routes.ts");
    expect(routes).toMatch(/app\.get\("\/api\/rent\/my-cars"/);
    expect(routes).toMatch(/listOwnerCars\(userIdOf\(req\)\)/);
  });
});

describe("impact: POST /api/rent/my-cars (routes.ts → createOwnerCar)", () => {
  it("POST create door is authenticated and calls createOwnerCar", () => {
    const src = read("server/rental/routes.ts");
    expect(src).toMatch(/app\.post\("\/api\/rent\/my-cars"/);
    expect(src).toMatch(/createOwnerCar\(userIdOf\(req\)/);
  });
});

describe("impact: PATCH /api/rent/my-cars/:id (routes.ts → updateOwnerCar)", () => {
  it("PATCH owner save door calls updateOwnerCar", () => {
    const src = read("server/rental/routes.ts");
    expect(src).toMatch(/app\.patch\("\/api\/rent\/my-cars\/:id"/);
    expect(src).toMatch(/updateOwnerCar\(userIdOf\(req\), String\(req\.params\.id\)/);
  });
});

describe("impact: GET /api/admin/rental/cars (routes.ts → listAllCars)", () => {
  it("admin list door calls listAllCars", () => {
    const src = read("server/rental/routes.ts");
    expect(src).toMatch(/app\.get\("\/api\/admin\/rental\/cars"/);
    expect(src).toMatch(/listAllCars\(\)/);
  });
});

describe("impact: PATCH /api/admin/rental/cars/:id (routes.ts → updateFleetCar)", () => {
  it("admin PATCH fleet car calls updateFleetCar", () => {
    const src = read("server/rental/routes.ts");
    expect(src).toMatch(/app\.patch\("\/api\/admin\/rental\/cars\/:id"/);
    expect(src).toMatch(/updateFleetCar\(String\(req\.params\.id\), req\.body/);
  });
});

describe("impact: POST /api/admin/rental/cars/:id/review (reviewOwnerCar)", () => {
  it("admin review route calls reviewOwnerCar for private cars", () => {
    const src = read("server/rental/routes.ts");
    expect(src).toMatch(/reviewOwnerCar\(String\(req\.params\.id\)/);
  });
});

describe("impact: quoteFor (bookings.ts)", () => {
  it("quoteFor loads cars through getListedCar in its own body", () => {
    const body = fnBody("server/rental/bookings.ts", "quoteFor");
    expect(body).toMatch(/await getListedCar\(carId, now\)/);
    expect(body).not.toMatch(/verifiedPhotoList/);
  });
});

describe("impact: confirmRental (bookings.ts)", () => {
  it("confirmRental re-checks qualificationProblems on the car in its own body", () => {
    const body = fnBody("server/rental/bookings.ts", "confirmRental");
    expect(body).toMatch(/qualificationProblems\(car/);
    expect(body).not.toMatch(/verifiedPhotoList/);
    expect(body).not.toMatch(/status !== "confirmed"/);
  });
});

describe("impact: collectRental (bookings.ts)", () => {
  it("collectRental only from confirmed and verifies collection photos in its own body", () => {
    const body = fnBody("server/rental/bookings.ts", "collectRental");
    expect(body).toMatch(/status !== "confirmed"/);
    expect(body).toMatch(/verifiedPhotoList\(body\?\.photos, actorId, "collection photo"\)/);
    expect(body).not.toMatch(/"return photo"/);
  });
});

describe("impact: returnRental (bookings.ts)", () => {
  it("returnRental settles with settleReturn and return photos, not collection photos", () => {
    const body = fnBody("server/rental/bookings.ts", "returnRental");
    expect(body).toMatch(/settleReturn\(/);
    expect(body).toMatch(/verifiedPhotoList\(body\?\.photos, actorId, "return photo"\)/);
    expect(body).not.toMatch(/"collection photo"/);
  });
});

describe("impact: RentPage / MyCars", () => {
  it("RentPage My cars tab embeds MyCars", () => {
    const src = read("client/src/pages/RentPage.tsx");
    expect(src).toMatch(/import \{ MyCars \}/);
    expect(src).toMatch(/tab === "cars".*<MyCars/s);
    expect(src).toMatch(/button-rent-tab-cars/);
  });
});

describe("impact: MyCars doorway (MyCars.tsx)", () => {
  it("MyCars hides Edit and title opener while listed", () => {
    const src = read("client/src/components/rental/MyCars.tsx");
    expect(src).toMatch(/c\.status !== "listed" && setEditingId\(c\.id\)/);
    expect(src).toMatch(/\{c\.status !== "listed" && \(/);
    expect(src).toMatch(/button-owner-edit-car-\$\{c\.id\}/);
  });
});

describe("impact: OwnerCarForm (MyCars.tsx)", () => {
  it("OwnerCarForm PATCH save and prefilled state live in MyCars", () => {
    const src = read("client/src/components/rental/MyCars.tsx");
    expect(src).toMatch(/function OwnerCarForm/);
    expect(src).toMatch(/PATCH.*\/api\/rent\/my-cars\/\$\{car\.id\}/);
    expect(src).toMatch(/dateFieldValue/);
    expect(src).toMatch(/form-owner-car-edit-\$\{car/);
  });
});

describe("impact: PhotoPicker (MyCars.tsx)", () => {
  it("PhotoPicker is shared from RentalPanel", () => {
    const my = read("client/src/components/rental/MyCars.tsx");
    const panel = read("client/src/components/admin/RentalPanel.tsx");
    expect(my).toMatch(/PhotoPicker/);
    expect(panel).toMatch(/export function PhotoPicker/);
  });
});

describe("impact: DocUpload (MyCars.tsx)", () => {
  it("DocUpload wraps ObjectUploader for owner papers", () => {
    const src = read("client/src/components/rental/MyCars.tsx");
    expect(src).toMatch(/function DocUpload/);
    expect(src).toMatch(/button-owner-doc-registration/);
  });
});

describe("impact: pick-up field (MyCars.tsx)", () => {
  it("pick-up uses AddressAutocomplete", () => {
    const src = read("client/src/components/rental/MyCars.tsx");
    expect(src).toMatch(/AddressAutocomplete/);
    expect(src).toMatch(/input-owner-pickup/);
  });
});

describe("impact: owner form fee labels (MyCars.tsx)", () => {
  it("deposit label is separate from per-mile and per-late-hour labels", () => {
    const src = read("client/src/components/rental/MyCars.tsx");
    expect(src).toMatch(/field\("deposit", "Deposit \(\$100 to \$1,000; blank = \$250\)"/);
    expect(src).toMatch(/field\("extraMileFee", "Per extra mile \(\$\)"/);
    expect(src).toMatch(/field\("lateHourFee", "Per late hour \(\$\)"/);
  });
});

describe("impact: button registers (shipped-buttons + audit baseline)", () => {
  it("owner edit doorway buttons are registered in shipped-buttons", () => {
    const { shipped } = JSON.parse(read("scripts/e2e/shipped-buttons.json")) as { shipped: string[] };
    for (const id of ["button-owner-edit-car-*", "button-owner-open-car-*", "button-owner-save-car-edit-*", "button-owner-cancel-edit-*"]) {
      expect(shipped).toContain(id);
    }
  });
  it("list and hide neighbour buttons are registered in shipped-buttons and baseline", () => {
    const { shipped } = JSON.parse(read("scripts/e2e/shipped-buttons.json")) as { shipped: string[] };
    const baseline = JSON.parse(read("scripts/e2e/button-audit-baseline.json")) as { known: string[]; unreachable: Record<string, string> };
    for (const id of ["button-owner-list-car-*", "button-owner-hide-car-*"]) {
      expect(shipped).toContain(id);
      expect(baseline.known).toContain(id);
      expect(baseline.unreachable[id]).toMatch(/journey 59/);
    }
  });
  it("Edit is in the audit register; journey 59 opens the form through the title, not Edit car", () => {
    const baseline = JSON.parse(read("scripts/e2e/button-audit-baseline.json")) as { unreachable: Record<string, string> };
    expect(baseline.unreachable["button-owner-edit-car-*"]).toMatch(/journey 59/);
    expect(baseline.unreachable["button-owner-edit-car-*"]).not.toMatch(/clicks Edit car/);
    expect(baseline.unreachable["button-owner-open-car-*"]).toMatch(/title opens edit/);
    expect(baseline.unreachable["button-owner-open-car-*"]).toMatch(/journey 59/);
  });
});

describe("impact: fleet/admin RentalPanel neighbour", () => {
  it("MyCars imports PhotoPicker from RentalPanel", () => {
    const my = read("client/src/components/rental/MyCars.tsx");
    expect(my).toMatch(/from "@\/components\/admin\/RentalPanel"/);
  });
});

describe("impact: qualificationProblems pending review (journey 59 sound)", () => {
  it("after papers are complete the only problem is PG Ride has not checked the papers yet", () => {
    const problems = qualificationProblems(completePrivate, now);
    expect(problems).toEqual(["PG Ride has not checked the papers yet."]);
  });
  it("approval clears problems for a complete private car", () => {
    expect(qualificationProblems({ ...completePrivate, reviewStatus: "approved" }, now)).toEqual([]);
  });
});

describe("impact: money to the cent (quoteRental + settleReturn)", () => {
  it("quoteRental totals 2 days at $55.55 to $111.10 with $250.00 deposit", () => {
    const starts = new Date("2026-07-01T10:00:00.000Z");
    const ends = new Date("2026-07-03T10:00:00.000Z");
    const q = quoteRental(
      { dailyPrice: "55.55", deposit: "250.00", milesPerDay: 150 },
      starts,
      ends,
      new Date("2026-06-01T00:00:00.000Z"),
    );
    expect(q.ok).toBe(true);
    if (q.ok) {
      expect(q.quote.days).toBe(2);
      expect(q.quote.rentalTotal).toBe(111.1);
      expect(q.quote.dailyPrice).toBe(55.55);
      expect(q.quote.deposit).toBe(250);
    }
  });
  it("settleReturn charges exactly $0.40 per extra mile on a $250.00 deposit", () => {
    const s = settleReturn({
      milesAllowed: 300,
      collectOdometer: 10000,
      returnOdometer: 10400,
      extraMileFee: "0.40",
      endsAt: "2026-10-03T10:00:00Z",
      returnedAt: "2026-10-03T09:00:00Z",
      lateHourFee: "15.00",
      deposit: "250.00",
    });
    expect(s.ok && s.settlement).toMatchObject({ extraMiles: 100, extraMilesCharge: 40, fromDeposit: 40, depositReleased: 210 });
  });
  it("settleReturn charges exactly $15.00 per late hour started (no grace)", () => {
    const s = settleReturn({
      milesAllowed: 300,
      collectOdometer: 10000,
      returnOdometer: 10000,
      extraMileFee: "0.40",
      endsAt: "2026-10-03T10:00:00Z",
      returnedAt: "2026-10-03T10:01:00Z",
      lateHourFee: "15.00",
      deposit: "250.00",
    });
    expect(s.ok && s.settlement).toMatchObject({ lateHours: 1, lateCharge: 15, fromDeposit: 15, depositReleased: 235 });
  });
});

describe("impact: REVIEWED_FIELDS (pending-review return)", () => {
  it("license plate is a reviewed field", () => {
    expect(REVIEWED_FIELDS).toContain("licensePlate");
  });
});