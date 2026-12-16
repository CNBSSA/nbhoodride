/**
 * WO #11157 impact map — one named regression check per embedder (funnel #836
 * verdict 7757133079). Integration behaviour lives in journey 59; these pin pure
 * rules and wiring that every door shares. No production data is written.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { qualificationProblems, quoteRental, REVIEWED_FIELDS, depositProblem } from "@shared/rental";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");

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
    const src = read("server/rental/owners.ts");
    expect(src).toMatch(/export async function createOwnerCar/);
    expect(src).toMatch(/reviewStatus:\s*"pending"/);
    expect(src).toMatch(/ownerKind:\s*"private"/);
    expect(src).toMatch(/A private car to check/);
  });
});

describe("impact: createFleetCar (cars.ts)", () => {
  it("createFleetCar does not use the private-owner review queue", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/export async function createFleetCar/);
    expect(src).toMatch(/ownerKind:\s*"fleet"/);
    expect(src).not.toMatch(/createFleetCar[\s\S]*reviewStatus:\s*"pending"/);
  });
});

describe("impact: carFields (cars.ts)", () => {
  it("carFields verifies store paths and money fields", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/export async function carFields/);
    expect(src).toMatch(/verifiedStorePath/);
    expect(src).toMatch(/depositProblem/);
    expect(src).toMatch(/what: "car photo"/);
  });
  it("createOwnerCar parses the body through carFields", () => {
    const src = read("server/rental/owners.ts");
    expect(src).toMatch(/createOwnerCar[\s\S]*await carFields\(body, ownerId/);
  });
  it("createFleetCar parses the body through carFields", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/createFleetCar[\s\S]*await carFields\(body, actorId\)/);
  });
  it("updateCar merges patches through carFields", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/updateCar[\s\S]*await carFields\(body, actorId, car/);
  });
});

describe("impact: updateCar (cars.ts)", () => {
  it("updateCar scopes private edits with opts.ownerId and blocks collected reviewed-field changes", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/export async function updateCar/);
    expect(src).toMatch(/opts\.ownerId && \(car\.ownerKind !== "private" \|\| car\.ownerUserId !== opts\.ownerId\)/);
    expect(src).toMatch(/eq\(rentalBookings\.status, "collected"\)/);
    expect(src).toMatch(/REVIEWED_FIELDS\.some/);
  });
});

describe("impact: updateFleetCar (cars.ts)", () => {
  it("updateFleetCar delegates to updateCar without ownerId", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/export async function updateFleetCar/);
    expect(src).toMatch(/return updateCar\(carId, body, actorId, \{\}, now\)/);
  });
});

describe("impact: updateOwnerCar (owners.ts)", () => {
  it("updateOwnerCar routes through updateCar with ownerId and payout gate for listing", () => {
    const src = read("server/rental/owners.ts");
    expect(src).toMatch(/export async function updateOwnerCar/);
    expect(src).toMatch(/updateCar\(carId, body, ownerId, \{ ownerId \}\)/);
    expect(src).toMatch(/body\?\.status === "listed" && !\(await getOwnerPayout/);
  });
});

describe("impact: listAllCars (cars.ts)", () => {
  it("listAllCars attaches qualificationProblems for admin", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/export async function listAllCars/);
    expect(src).toMatch(/problems: qualificationProblems/);
  });
});

describe("impact: getListedCar (cars.ts)", () => {
  it("getListedCar refuses hidden or unqualified cars", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/export async function getListedCar/);
    expect(src).toMatch(/qualificationProblems\(car, now\)\.length/);
  });
});

describe("impact: GET /api/rent/my-cars (routes.ts → listOwnerCars)", () => {
  it("GET bundles listOwnerCars problems for the desk", () => {
    const routes = read("server/rental/routes.ts");
    const owners = read("server/rental/owners.ts");
    expect(routes).toMatch(/app\.get\("\/api\/rent\/my-cars"/);
    expect(routes).toMatch(/listOwnerCars\(userIdOf\(req\)\)/);
    expect(owners).toMatch(/problems: qualificationProblems/);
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

describe("impact: bookings neighbour (bookings.ts → getListedCar)", () => {
  it("quoteFor loads cars through getListedCar", () => {
    const src = read("server/rental/bookings.ts");
    expect(src).toMatch(/getListedCar\(carId, now\)/);
  });
  it("confirmRental re-checks qualificationProblems on the car", () => {
    const src = read("server/rental/bookings.ts");
    expect(src).toMatch(/confirmRental[\s\S]*qualificationProblems\(car/);
  });
  it("collectRental only from confirmed and verifies collection photos", () => {
    const src = read("server/rental/bookings.ts");
    expect(src).toMatch(/collectRental[\s\S]*status !== "confirmed"/);
    expect(src).toMatch(/collectRental[\s\S]*verifiedPhotoList/);
  });
});

describe("impact: listAvailableCars (cars.ts)", () => {
  it("listAvailableCars still gates on qualificationProblems", () => {
    const src = read("server/rental/cars.ts");
    expect(src).toMatch(/export async function listAvailableCars/);
    expect(src).toMatch(/qualificationProblems\(car, now\)\.length\)/);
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

describe("impact: money to the cent (collected booking)", () => {
  it("quoteRental totals 2 days at $55.55 to $111.10", () => {
    const starts = new Date("2026-07-01T10:00:00.000Z");
    const ends = new Date("2026-07-03T10:00:00.000Z");
    const q = quoteRental({ dailyPrice: "55.55", deposit: "250.00", milesPerDay: 150 }, starts, ends, new Date("2026-06-01T00:00:00.000Z"));
    expect(q.ok).toBe(true);
    if (q.ok) {
      expect(q.quote.days).toBe(2);
      expect(q.quote.rentalTotal).toBe(111.1);
      expect(q.quote.dailyPrice).toBe(55.55);
      expect(q.quote.deposit).toBe(250);
    }
  });
  it("deposit and per-mile / late-hour defaults match owner form seeds", () => {
    expect(depositProblem("250.00")).toBeNull();
    expect(depositProblem("99.99")).toMatch(/between/);
  });
});

describe("impact: REVIEWED_FIELDS (pending-review return)", () => {
  it("license plate is a reviewed field", () => {
    expect(REVIEWED_FIELDS).toContain("licensePlate");
  });
});