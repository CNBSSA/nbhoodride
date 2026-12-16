/**
 * WO #11159 named mutations: run vitest on cars.listing.test.ts after each
 * temporary defect reintroduced. Restores production files after every case.
 * Usage: node scripts/wo-11159-mutations.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const carsPath = join(root, "server/rental/cars.ts");
const rentPath = join(root, "client/src/pages/RentPage.tsx");
const sharedPath = join(root, "shared/rental.ts");
const origCars = readFileSync(carsPath, "utf8");
const origRent = readFileSync(rentPath, "utf8");
const origShared = readFileSync(sharedPath, "utf8");

const vitest = () => spawnSync("npx", ["vitest", "run", "server/rental/cars.listing.test.ts"], { cwd: root, encoding: "utf8" });

const mutations = [
  {
    name: "restore-skip-on-overlap",
    apply: () => {
      let s = origCars.replace(
        "    const held = await holdingBookings(car.id);\n    out.push(publicListedCar(car, held, window));",
        "    if (window) {\n      const held = await holdingBookings(car.id);\n      if (held.some((b: any) => rentalsOverlap(b, window))) continue;\n    }\n    out.push(publicListedCar(car, [], window));",
      );
      writeFileSync(carsPath, s);
    },
    expectFailTitle: "listAvailableCars does not skip cars when a hold overlaps",
  },
  {
    name: "tag-whole-car-unavailable-regardless-of-period",
    apply: () => {
      writeFileSync(sharedPath, origShared.replace(
        "return holds.some((h) => rentalsOverlap(h, window));",
        "return holds.length > 0;",
      ));
    },
    expectFailTitle: "adjacent (ends=starts) is available",
  },
  {
    name: "include-cancelled-booking-as-holding",
    apply: () => {
      writeFileSync(carsPath, origCars.replace(
        "inArray(rentalBookings.status, [...HOLDS_THE_CAR])",
        "inArray(rentalBookings.status, [...HOLDS_THE_CAR, 'declined'] as any)",
      ));
    },
    expectFailTitle: "holdingBookings keeps cancelled and requested rentals out",
  },
  {
    name: "leak-booking-id-in-bookedPeriods",
    apply: () => {
      writeFileSync(sharedPath, origShared.replace(
        "return holds.map((h) => ({\n    startsAt: new Date(h.startsAt).toISOString(),\n    endsAt: new Date(h.endsAt).toISOString(),\n  }));",
        "return holds.map((h: any) => ({\n    id: h.id,\n    startsAt: new Date(h.startsAt).toISOString(),\n    endsAt: new Date(h.endsAt).toISOString(),\n  }));",
      ));
    },
    expectFailTitle: "never leaks booking ids",
  },
  {
    name: "remove-rentpage-booked-tag",
    apply: () => {
      writeFileSync(rentPath, origRent.replace(/\n            \{car\.bookedForWindow === true && \([\s\S]*?\)\}\n/, "\n"));
    },
    expectFailTitle: "RentPage renders the booked tag",
  },
];

let failedMutations = 0;
for (const m of mutations) {
  m.apply();
  const r = vitest();
  const out = r.stdout + r.stderr;
  const failed = out.includes("FAIL") || r.status !== 0;
  const hit = out.includes(m.expectFailTitle);
  console.log(`MUTATION ${m.name} exit=${r.status} failed_run=${failed} expected_title_seen=${hit}`);
  console.log(out.split("\n").filter((l) => /FAIL|✓|×|passed|failed/i.test(l)).join("\n"));
  if (!failed || !hit) failedMutations++;
  writeFileSync(carsPath, origCars);
  writeFileSync(rentPath, origRent);
  writeFileSync(sharedPath, origShared);
}
console.log(`MUTATIONS_DONE failedMutations=${failedMutations}`);
process.exit(failedMutations === 0 ? 0 : 1);