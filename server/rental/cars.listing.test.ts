import { describe, it, expect, vi } from "vitest";

const { mockWhere, mockSelect } = vi.hoisted(() => {
  process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://127.0.0.1:5432/pgride_test";
  const mockWhere = vi.fn();
  const mockFrom = vi.fn(() => ({ where: mockWhere }));
  const mockSelect = vi.fn(() => ({ from: mockFrom }));
  return { mockWhere, mockSelect };
});
vi.mock("../db", () => ({ db: { select: mockSelect } }));
import {
  ASSIGNMENT_HOLDS_THE_CAR,
  HOLDS_THE_CAR,
  bookedPeriodsOverlappingWindow,
  rentalBookedForWindow,
  rentalBookedPeriods,
  rentalsOverlap,
} from "@shared/rental";
import { listAvailableCars, publicListedCar } from "./cars";
import type { RentalCar } from "@shared/schema";

const hold = (starts: string, ends: string) => ({ startsAt: new Date(starts), endsAt: new Date(ends) });

const qualifiedCar = (id: string): RentalCar =>
  ({
    id,
    status: "listed",
    ownerKind: "fleet",
    make: "Honda",
    model: "Fit",
    year: 2022,
    color: "Blue",
    seats: 5,
    vehicleType: "standard",
    photos: ["/a", "/b", "/c", "/d"],
    dailyPrice: "40.00",
    deposit: "200.00",
    milesPerDay: 80,
    extraMileFee: "0.50",
    lateHourFee: "10.00",
    pickupLocation: { lat: 38.9, lng: -76.8, address: "Lot" },
    licensePlate: "X",
    vin: "1HGCM82633A004352",
    inspectionExpires: new Date("2030-01-01"),
    registrationExpires: new Date("2030-01-01"),
    insuranceExpires: new Date("2030-01-01"),
  }) as RentalCar;

describe("rental browse periods (WO #11159)", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");

  it("overlapping window still lists the car tagged booked for exactly that period", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-11T10:00:00.000Z"), endsAt: new Date("2026-12-12T10:00:00.000Z") };
    const row = publicListedCar(qualifiedCar("c-overlap"), holds, window, now);
    expect(row.bookedForWindow).toBe(true);
    expect(row.id).toBe("c-overlap");
    expect(rentalBookedForWindow(holds, window)).toBe(true);
    expect(rentalBookedPeriods(holds, now)).toEqual([
      { startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-13T10:00:00.000Z" },
    ]);
  });

  it("adjacent (ends=starts) is available for the next window", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-13T10:00:00.000Z"), endsAt: new Date("2026-12-15T10:00:00.000Z") };
    expect(publicListedCar(qualifiedCar("c-adj"), holds, window, now).bookedForWindow).toBe(false);
    expect(rentalBookedForWindow(holds, window)).toBe(false);
    expect(rentalsOverlap(holds[0], window)).toBe(false);
  });

  it("before and after the hold the car is available for those windows", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const before = { startsAt: new Date("2026-12-05T10:00:00.000Z"), endsAt: new Date("2026-12-09T10:00:00.000Z") };
    const after = { startsAt: new Date("2026-12-20T10:00:00.000Z"), endsAt: new Date("2026-12-22T10:00:00.000Z") };
    expect(publicListedCar(qualifiedCar("c-bef"), holds, before, now).bookedForWindow).toBe(false);
    expect(publicListedCar(qualifiedCar("c-aft"), holds, after, now).bookedForWindow).toBe(false);
  });

  it("multi-booking periods are sorted and all named for future stays", () => {
    const holds = [
      hold("2026-12-20T10:00:00.000Z", "2026-12-22T10:00:00.000Z"),
      hold("2026-12-05T10:00:00.000Z", "2026-12-06T10:00:00.000Z"),
    ];
    const periods = rentalBookedPeriods(holds, now);
    expect(periods).toEqual([
      { startsAt: "2026-12-05T10:00:00.000Z", endsAt: "2026-12-06T10:00:00.000Z" },
      { startsAt: "2026-12-20T10:00:00.000Z", endsAt: "2026-12-22T10:00:00.000Z" },
    ]);
    expect(rentalBookedForWindow(holds, { startsAt: holds[1].startsAt, endsAt: new Date("2026-12-05T18:00:00.000Z") })).toBe(true);
  });

  it("never leaks booking ids or private fields in bookedPeriods", () => {
    const holds = [{ id: "secret-booking-id", startsAt: new Date("2026-12-10T10:00:00.000Z"), endsAt: new Date("2026-12-13T10:00:00.000Z") } as any];
    for (const p of rentalBookedPeriods(holds, now)) {
      expect(p).toEqual({ startsAt: expect.any(String), endsAt: expect.any(String) });
      expect(Object.keys(p)).toEqual(["startsAt", "endsAt"]);
    }
    const row = publicListedCar(qualifiedCar("c-privacy"), holds, undefined, now);
    expect(row.bookedPeriods?.every((p) => Object.keys(p).sort().join() === "endsAt,startsAt")).toBe(true);
  });

  it("drops historical periods that already ended from the public payload", () => {
    const holds = [
      hold("2026-11-20T10:00:00.000Z", "2026-11-25T10:00:00.000Z"),
      hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z"),
    ];
    expect(rentalBookedPeriods(holds, now)).toEqual([
      { startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-13T10:00:00.000Z" },
    ]);
  });

  it("holding scope keeps cancelled and requested rentals out of the hold statuses", () => {
    expect(HOLDS_THE_CAR).toEqual(expect.arrayContaining(["confirmed", "collected", "returned"]));
    expect(HOLDS_THE_CAR).not.toContain("declined");
    expect(HOLDS_THE_CAR).not.toContain("requested");
    expect(ASSIGNMENT_HOLDS_THE_CAR).toEqual(expect.arrayContaining(["assigned", "active"]));
  });

  it("browse window picks the overlapping booked period for display", () => {
    const periods = rentalBookedPeriods(
      [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")],
      now,
    );
    const window = { startsAt: "2026-12-11T10:00:00.000Z", endsAt: "2026-12-12T10:00:00.000Z" };
    expect(bookedPeriodsOverlappingWindow(periods, window)).toEqual([
      { startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-13T10:00:00.000Z" },
    ]);
  });
});

describe("WO11159 mutation guards (RED if browse defect returns)", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");

  it("restore-skip-on-overlap: overlapping browse still returns the listed car tagged booked", async () => {
    const car = qualifiedCar("mut-skip");
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-11T10:00:00.000Z"), endsAt: new Date("2026-12-12T10:00:00.000Z") };
    mockWhere
      .mockResolvedValueOnce([car])
      .mockResolvedValueOnce([{ id: "booking-1", ...holds[0] }])
      .mockResolvedValueOnce([]);
    const rows = await listAvailableCars(window, now);
    expect(rows).toHaveLength(1);
    expect(rows[0].bookedForWindow).toBe(true);
    expect(rows[0].dailyPrice).toBe("40.00");
  });

  it("tag-whole-car-unavailable-regardless-of-period: adjacent window is not booked", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-13T10:00:00.000Z"), endsAt: new Date("2026-12-15T10:00:00.000Z") };
    expect(publicListedCar(qualifiedCar("mut-adj"), holds, window, now).bookedForWindow).toBe(false);
  });

  it("include-cancelled-booking-as-holding: declined is not a holding rental status", () => {
    expect(HOLDS_THE_CAR).not.toContain("declined");
  });

  it("leak-booking-id-in-bookedPeriods: periods stay dates-only on the public row", () => {
    const holds = [{ id: "b-1", startsAt: new Date("2026-12-10T10:00:00.000Z"), endsAt: new Date("2026-12-13T10:00:00.000Z") } as any];
    const row = publicListedCar(qualifiedCar("mut-leak"), holds, undefined, now);
    expect(row.bookedPeriods?.[0]).toEqual({ startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-13T10:00:00.000Z" });
  });

  it("bookedForWindow-false-on-overlap-window: overlapping browse must not report available (bookedForWindow true)", () => {
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-11T10:00:00.000Z"), endsAt: new Date("2026-12-12T10:00:00.000Z") };
    expect(publicListedCar(qualifiedCar("mut-overlap-false"), holds, window, now).bookedForWindow).toBe(true);
    expect(rentalBookedForWindow(holds, window)).toBe(true);
  });

  it("historical-period-leaked: past stays stay out of bookedPeriods", () => {
    const holds = [
      hold("2026-11-01T10:00:00.000Z", "2026-11-05T10:00:00.000Z"),
      hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z"),
    ];
    expect(rentalBookedPeriods(holds, now)).toHaveLength(1);
  });

  it("hidden-or-unqualified: listAvailableCars omits unqualified listed cars", async () => {
    mockWhere.mockReset();
    mockWhere.mockResolvedValueOnce([{ ...qualifiedCar("mut-bad"), photos: ["/a"] }]);
    const rows = await listAvailableCars(undefined, now);
    expect(rows).toHaveLength(0);
  });

  it("hidden-status-listed: listAvailableCars omits hidden cars even if the row query returns them", async () => {
    mockWhere.mockReset();
    mockWhere.mockResolvedValueOnce([{ ...qualifiedCar("mut-hidden"), status: "hidden" }]);
    const rows = await listAvailableCars(undefined, now);
    expect(rows).toHaveLength(0);
  });
});

describe("GET /api/rent/cars entry path (listAvailableCars)", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");

  it("does not skip a listed qualified car when a hold overlaps the browse window", async () => {
    const car = qualifiedCar("api-listed");
    const holds = [hold("2026-12-10T10:00:00.000Z", "2026-12-13T10:00:00.000Z")];
    const window = { startsAt: new Date("2026-12-11T10:00:00.000Z"), endsAt: new Date("2026-12-12T10:00:00.000Z") };
    mockWhere
      .mockResolvedValueOnce([car])
      .mockResolvedValueOnce([{ id: "booking-1", ...holds[0] }])
      .mockResolvedValueOnce([]);
    const rows = await listAvailableCars(window, now);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("api-listed");
    expect(rows[0].bookedForWindow).toBe(true);
    expect(rows[0].dailyPrice).toBe("40.00");
    expect(rows[0].deposit).toBe("200.00");
  });

  it("omits unqualified listed cars from the browse list", async () => {
    mockWhere.mockResolvedValueOnce([{ ...qualifiedCar("api-bad"), photos: ["/a"] }]);
    const rows = await listAvailableCars(undefined, now);
    expect(rows).toHaveLength(0);
  });
});