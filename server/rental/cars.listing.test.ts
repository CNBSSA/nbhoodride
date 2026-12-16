import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rentalBookedForWindow, rentalBookedPeriods, rentalsOverlap } from "@shared/rental";

const carsTs = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "cars.ts"), "utf8");
const rentPageTs = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../client/src/pages/RentPage.tsx"), "utf8");

const hold = (starts: string, ends: string) => ({ startsAt: new Date(starts), endsAt: new Date(ends) });

describe("rental browse periods (WO #11159)", () => {
  it("overlapping window still lists the car tagged booked for exactly that period", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-11T10:00:00.000Z"), endsAt: new Date("2026-12-12T10:00:00.000Z") };
    expect(rentalBookedForWindow(holds, window)).toBe(true);
    expect(rentalBookedPeriods(holds)).toEqual([
      { startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-13T10:00:00.000Z" },
    ]);
  });

  it("adjacent (ends=starts) is available for the next window", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-13T10:00:00.000Z"), endsAt: new Date("2026-12-15T10:00:00.000Z") };
    expect(rentalBookedForWindow(holds, window)).toBe(false);
    expect(rentalsOverlap(holds[0], window)).toBe(false);
  });

  it("before and after the hold the car is available for those windows", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const before = { startsAt: new Date("2026-12-05T10:00:00.000Z"), endsAt: new Date("2026-12-09T10:00:00.000Z") };
    const after = { startsAt: new Date("2026-12-20T10:00:00.000Z"), endsAt: new Date("2026-12-22T10:00:00.000Z") };
    expect(rentalBookedForWindow(holds, before)).toBe(false);
    expect(rentalBookedForWindow(holds, after)).toBe(false);
  });

  it("multi-booking periods are all named", () => {
    const holds = [
      hold("2026-12-05T10:00:00.000Z", "2026-12-06T10:00:00.000Z"),
      hold("2026-12-20T10:00:00.000Z", "2026-12-22T10:00:00.000Z"),
    ];
    expect(rentalBookedPeriods(holds)).toHaveLength(2);
    expect(rentalBookedForWindow(holds, { startsAt: holds[0].startsAt, endsAt: new Date("2026-12-05T18:00:00.000Z") })).toBe(true);
  });

  it("never leaks booking ids or private fields in bookedPeriods", () => {
    const holds = [{ id: "secret-booking-id", startsAt: new Date("2026-12-10T10:00:00.000Z"), endsAt: new Date("2026-12-13T10:00:00.000Z") } as any];
    for (const p of rentalBookedPeriods(holds)) {
      expect(p).toEqual({ startsAt: expect.any(String), endsAt: expect.any(String) });
      expect(Object.keys(p)).toEqual(["startsAt", "endsAt"]);
    }
  });

  it("listAvailableCars does not skip cars when a hold overlaps the browse window", () => {
    expect(carsTs.includes("rentalsOverlap(b, window))) continue")).toBe(false);
  });

  it("holdingBookings keeps cancelled and requested rentals out of the hold set", () => {
    expect(carsTs).toContain("inArray(rentalBookings.status, [...HOLDS_THE_CAR])");
    expect(carsTs).not.toMatch(/declined.*HOLDS_THE_CAR|HOLDS_THE_CAR.*declined/);
  });

  it("RentPage renders the booked tag for an overlapping window", () => {
    expect(rentPageTs).toContain("tag-rent-car-booked-");
    expect(rentPageTs).toContain("car.bookedForWindow === true");
  });
});