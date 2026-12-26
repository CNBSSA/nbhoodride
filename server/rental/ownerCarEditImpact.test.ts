/**
 * WO #11157 impact map — function-scoped embedder checks (funnel #836 verdict
 * 7758421996). Integration behaviour lives in journey 59; these pin pure rules
 * and per-function wiring. No production data is written.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { qualificationProblems, quoteRental, REVIEWED_FIELDS, settleReturn } from "@shared/rental";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");

/** Bounded export-function body slice (test-only; no production helper module). */
function extractExportFunctionBody(source: string, name: string): string {
  const re = new RegExp(`export (?:async )?function ${name}\\s*\\(`);
  const m = re.exec(source);
  if (!m) throw new Error(`export function ${name} not found`);
  return sliceFunctionFrom(source, m.index, m[0].length - 1);
}

function extractFunctionBody(source: string, name: string): string {
  const re = new RegExp(`(?:^|\\n)(?:export )?(?:async )?function ${name}\\s*\\(`);
  const m = re.exec(source);
  if (!m) throw new Error(`function ${name} not found`);
  const open = source.indexOf("(", m.index + m[0].length - 1);
  return sliceFunctionFrom(source, m.index, 1 + (open - (m.index + m[0].length - 1)));
}

function sliceFunctionFrom(source: string, declStart: number, paramOpenOffset: number): string {
  const paramOpen = declStart + paramOpenOffset;
  let paren = 0;
  let i = paramOpen;
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === "(") paren++;
    else if (c === ")") {
      paren--;
      if (paren === 0) {
        i++;
        break;
      }
    }
  }
  if (paren !== 0) throw new Error("unclosed params");

  let angle = 0;
  let retBrace = 0;
  let bodyStart = -1;
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === "<") angle++;
    else if (c === ">") angle = Math.max(0, angle - 1);
    else if (angle === 0 && retBrace === 0 && c === "{") {
      bodyStart = i;
      break;
    } else if (angle === 0 && c === "{") retBrace++;
    else if (angle === 0 && c === "}") retBrace = Math.max(0, retBrace - 1);
  }
  if (bodyStart < 0) throw new Error("no body brace");

  let depth = 0;
  for (let j = bodyStart; j < source.length; j++) {
    if (source[j] === "{") depth++;
    else if (source[j] === "}") {
      depth--;
      if (depth === 0) return source.slice(declStart, j + 1);
    }
  }
  throw new Error("unclosed body");
}

function extractAppRouteBlock(source: string, method: "get" | "post" | "patch", path: string): string {
  const esc = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`app\\.${method}\\("${esc}"`).exec(source);
  if (!m) throw new Error(`route ${method} ${path} not found`);
  const idx = m.index;
  const asyncIdx = source.indexOf("async (", idx);
  if (asyncIdx < 0 || asyncIdx > idx + 400) throw new Error(`no async handler for ${method} ${path}`);
  const arrow = source.indexOf("=>", asyncIdx);
  const bodyBrace = source.indexOf("{", arrow);
  let depth = 0;
  let bodyEnd = -1;
  for (let j = bodyBrace; j < source.length; j++) {
    if (source[j] === "{") depth++;
    else if (source[j] === "}") {
      depth--;
      if (depth === 0) {
        bodyEnd = j;
        break;
      }
    }
  }
  if (bodyEnd < 0) throw new Error(`unclosed handler for ${method} ${path}`);
  let end = bodyEnd + 1;
  while (end < source.length && /\s/.test(source[end])) end++;
  if (source.slice(end, end + 2) === ");") end += 2;
  return source.slice(idx, end);
}

const fnBody = (rel: string, name: string) => extractExportFunctionBody(read(rel), name);
const compBody = (rel: string, name: string) => extractFunctionBody(read(rel), name);
const routeBlock = (method: "get" | "post" | "patch", path: string) =>
  extractAppRouteBlock(read("server/rental/routes.ts"), method, path);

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
    // Since WO #11346 the call also names the kind and who may exempt.
    expect(body).toMatch(/await carFields\(body, actorId[,)]/);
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
  it("updateCar listing gate calls qualificationProblems(next, now)", () => {
    const body = fnBody("server/rental/cars.ts", "updateCar");
    expect(body).toMatch(/const problems = qualificationProblems\(next, now\)/);
    expect(body).toMatch(/if \(body\?\.status === "listed"\) throw new RentalError\("This car cannot be listed yet\./);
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
  it("GET door is authenticated and calls listOwnerCars", () => {
    const block = routeBlock("get", "/api/rent/my-cars");
    expect(block).toMatch(/isAuthenticated/);
    expect(block).toMatch(/listOwnerCars\(userIdOf\(req\)\)/);
  });
});

describe("impact: POST /api/rent/my-cars (routes.ts → createOwnerCar)", () => {
  it("POST create door is authenticated and calls createOwnerCar", () => {
    const block = routeBlock("post", "/api/rent/my-cars");
    expect(block).toMatch(/isAuthenticated/);
    expect(block).toMatch(/createOwnerCar\(userIdOf\(req\)/);
  });
});

describe("impact: PATCH /api/rent/my-cars/:id (routes.ts → updateOwnerCar)", () => {
  it("PATCH owner save door is authenticated and calls updateOwnerCar", () => {
    const block = routeBlock("patch", "/api/rent/my-cars/:id");
    expect(block).toMatch(/isAuthenticated/);
    expect(block).toMatch(/updateOwnerCar\(userIdOf\(req\), String\(req\.params\.id\)/);
  });
});

describe("impact: GET /api/admin/rental/cars (routes.ts → listAllCars)", () => {
  it("admin list door is admin session auth and calls listAllCars", () => {
    const block = routeBlock("get", "/api/admin/rental/cars");
    expect(block).toMatch(/isAdminOrSessionAuth/);
    expect(block).toMatch(/listAllCars\(\)/);
  });
});

describe("impact: PATCH /api/admin/rental/cars/:id (routes.ts → updateFleetCar)", () => {
  it("admin PATCH fleet car is admin session auth and calls updateFleetCar", () => {
    const block = routeBlock("patch", "/api/admin/rental/cars/:id");
    expect(block).toMatch(/isAdminOrSessionAuth/);
    expect(block).toMatch(/updateFleetCar\(String\(req\.params\.id\), req\.body/);
  });
});

describe("impact: POST /api/admin/rental/cars/:id/review (reviewOwnerCar)", () => {
  it("admin review door is admin session auth and calls reviewOwnerCar", () => {
    const block = routeBlock("post", "/api/admin/rental/cars/:id/review");
    expect(block).toMatch(/isAdminOrSessionAuth/);
    expect(block).toMatch(/reviewOwnerCar\(String\(req\.params\.id\)/);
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
  it("collectRental only from confirmed, verifies collection photos, and pins qualificationProblems(carNow, now)", () => {
    const body = fnBody("server/rental/bookings.ts", "collectRental");
    expect(body).toMatch(/status !== "confirmed"/);
    expect(body).toMatch(/verifiedPhotoList\(body\?\.photos, actorId, "collection photo"\)/);
    expect(body).toMatch(/qualificationProblems\(carNow, now\)/);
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
  it("RentPage My cars tab embeds MyCars on one line (no cross-tab slice)", () => {
    const src = read("client/src/pages/RentPage.tsx");
    expect(src).toMatch(/import \{ MyCars \}/);
    expect(src).toContain(
      '{tab === "cars" && (isAuthenticated ? <MyCars /> : <RentSignInPrompt action="list" />)}',
    );
    expect(src).toMatch(/button-rent-tab-cars/);
  });
});

describe("impact: MyCars doorway (MyCars.tsx)", () => {
  it("MyCars hides Edit and title opener while listed", () => {
    const body = compBody("client/src/components/rental/MyCars.tsx", "MyCars");
    expect(body).toMatch(/c\.status !== "listed" && setEditingId\(c\.id\)/);
    expect(body).toMatch(/\{c\.status !== "listed" && \(/);
    expect(body).toMatch(/button-owner-edit-car-\$\{c\.id\}/);
  });
});

describe("impact: OwnerCarForm (MyCars.tsx)", () => {
  it("OwnerCarForm PATCH save and prefilled state live in OwnerCarForm body", () => {
    const body = compBody("client/src/components/rental/MyCars.tsx", "OwnerCarForm");
    expect(body).toMatch(/PATCH.*\/api\/rent\/my-cars\/\$\{car\.id\}/);
    expect(body).toMatch(/dateFieldValue/);
    expect(body).toMatch(/form-owner-car-edit-\$\{car/);
    expect(body).toMatch(/button-owner-save-car-edit-\$\{car!\.id\}/);
    expect(body).toMatch(/button-owner-cancel-edit-\$\{car!\.id\}/);
  });
});

describe("impact: PhotoPicker (MyCars.tsx)", () => {
  it("PhotoPicker is exported from RentalPanel", () => {
    const panel = read("client/src/components/admin/RentalPanel.tsx");
    expect(panel).toMatch(/export function PhotoPicker/);
  });
  it("OwnerCarForm renders PhotoPicker with photos, setPhotos, and button-owner-photos", () => {
    const body = compBody("client/src/components/rental/MyCars.tsx", "OwnerCarForm");
    expect(body).toMatch(/<PhotoPicker photos=\{photos\} setPhotos=\{setPhotos\}/);
    expect(body).toMatch(/data-testid="button-owner-photos"/);
  });
});

describe("impact: DocUpload (MyCars.tsx)", () => {
  it("DocUpload wraps ObjectUploader for owner papers inside DocUpload body", () => {
    const body = compBody("client/src/components/rental/MyCars.tsx", "DocUpload");
    expect(body).toMatch(/ObjectUploader/);
  });
  it("OwnerCarForm wires all four owner paper slots", () => {
    const body = compBody("client/src/components/rental/MyCars.tsx", "OwnerCarForm");
    for (const id of [
      "button-owner-doc-registration",
      "button-owner-doc-insurance",
      "button-owner-doc-inspection",
      "button-owner-doc-ownership",
    ]) {
      expect(body).toContain(id);
    }
  });
});

describe("impact: pick-up field (OwnerCarForm in MyCars.tsx)", () => {
  it("pick-up uses AddressAutocomplete in OwnerCarForm", () => {
    const body = compBody("client/src/components/rental/MyCars.tsx", "OwnerCarForm");
    expect(body).toMatch(/AddressAutocomplete/);
    expect(body).toMatch(/input-owner-pickup/);
  });
});

describe("impact: owner form fee labels (OwnerCarForm in MyCars.tsx)", () => {
  it("deposit label is separate from per-mile and per-late-hour labels", () => {
    const body = compBody("client/src/components/rental/MyCars.tsx", "OwnerCarForm");
    expect(body).toMatch(/field\("deposit", "Deposit \(\$100 to \$1,000; blank = \$250\)"/);
    expect(body).toMatch(/field\("extraMileFee", "Per extra mile \(\$\)"/);
    expect(body).toMatch(/field\("lateHourFee", "Per late hour \(\$\)"/);
  });
});

describe("impact: button registers (shipped-buttons + audit baseline)", () => {
  it("owner edit doorway buttons are registered in shipped-buttons and audit known", () => {
    const { shipped } = JSON.parse(read("scripts/e2e/shipped-buttons.json")) as { shipped: string[] };
    const baseline = JSON.parse(read("scripts/e2e/button-audit-baseline.json")) as {
      known: string[];
      unreachable: Record<string, string>;
    };
    for (const id of [
      "button-owner-edit-car-*",
      "button-owner-open-car-*",
      "button-owner-save-car-edit-*",
      "button-owner-cancel-edit-*",
    ]) {
      expect(shipped).toContain(id);
      expect(baseline.known).toContain(id);
      expect(baseline.unreachable[id]).toMatch(/journey 63/);
    }
  });
  it("list and hide neighbour buttons are registered in shipped-buttons and baseline", () => {
    const { shipped } = JSON.parse(read("scripts/e2e/shipped-buttons.json")) as { shipped: string[] };
    const baseline = JSON.parse(read("scripts/e2e/button-audit-baseline.json")) as { known: string[]; unreachable: Record<string, string> };
    for (const id of ["button-owner-list-car-*", "button-owner-hide-car-*"]) {
      expect(shipped).toContain(id);
      expect(baseline.known).toContain(id);
      expect(baseline.unreachable[id]).toMatch(/journey 63/);
    }
  });
  it("Edit is in the audit register; journey 63 opens the form through the title, not Edit car", () => {
    const baseline = JSON.parse(read("scripts/e2e/button-audit-baseline.json")) as { unreachable: Record<string, string> };
    expect(baseline.unreachable["button-owner-edit-car-*"]).toMatch(/journey 63/);
    expect(baseline.unreachable["button-owner-edit-car-*"]).not.toMatch(/clicks Edit car/);
    expect(baseline.unreachable["button-owner-open-car-*"]).toMatch(/title opens edit/);
    expect(baseline.unreachable["button-owner-open-car-*"]).toMatch(/journey 63/);
    expect(baseline.unreachable["button-owner-save-car-edit-*"]).toMatch(/journey 63/);
    expect(baseline.unreachable["button-owner-cancel-edit-*"]).toMatch(/journey 63/);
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