import { describe, expect, it, vi, beforeEach } from "vitest";
import { WEEK_MS } from "@shared/rental";
import type { DriverCarAssignment, RentalCar } from "@shared/schema";

process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://127.0.0.1:5432/pgride_test";

const holdingBookingsMock = vi.fn();
vi.mock("./cars", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./cars")>();
  return { ...orig, holdingBookings: (...args: unknown[]) => holdingBookingsMock(...args) };
});

const mockSelectOutside = vi.fn();

const forUpdate = (rows: unknown) => ({ for: vi.fn().mockResolvedValue(rows) });
const whereChain = (rows: unknown) => ({ where: vi.fn().mockReturnValue(forUpdate(rows)), limit: vi.fn().mockResolvedValue(rows) });
const fromChain = (rows: unknown) => ({ from: vi.fn().mockReturnValue(whereChain(rows)) });

const txMock = {
  select: vi.fn(),
  update: vi.fn(),
};

vi.mock("../db", () => ({
  db: {
    select: (...args: unknown[]) => mockSelectOutside(...args),
    transaction: async (fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock),
  },
}));

vi.mock("../storage", () => ({
  storage: {
    getDriverProfile: vi.fn(),
    getUser: vi.fn(),
  },
}));

vi.mock("../stripeService", () => ({
  stripeService: { isEnabled: false },
  intentDeclined: () => false,
  stripeDeclined: () => false,
  stripeSaidNo: () => false,
}));

vi.mock("../telegramOps", () => ({ opsAlert: vi.fn(), formatOpsAlert: () => "" }));

import {
  extendFleetCar,
  handoverEndsAtAfterHoldingCheck,
  listFleetCarsForDrivers,
} from "./drivers";
import { RentalError } from "./cars";

const fleetCar = (): RentalCar =>
  ({
    id: "car-1",
    ownerKind: "fleet",
    status: "listed",
    make: "Honda",
    model: "Fit",
    year: 2022,
    color: "Blue",
    seats: 5,
    vehicleType: "standard",
    photos: ["/a", "/b", "/c", "/d"],
    weeklyDriverRent: "260.00",
    licensePlate: "PG1",
    vin: "1HGCM82633A004352",
    dailyPrice: "40.00",
    deposit: "200.00",
    milesPerDay: 80,
    pickupLocation: { lat: 38.9, lng: -76.8, address: "Lot" },
    inspectionExpires: new Date("2030-01-01"),
    registrationExpires: new Date("2030-01-01"),
    insuranceExpires: new Date("2030-01-01"),
  }) as RentalCar;

describe("fleet driver holding embedders (WO #11159 impact map)", () => {
  const assignId = "asgn-1";
  const aEnds = new Date("2026-12-15T12:00:00.000Z");

  it("handOverFleetCar:441 re-anchor keeps endsAt when rental blocks extension past assignment end", () => {
    const reanchored = new Date("2026-12-22T12:00:00.000Z");
    const held = [{ id: "rent-1", startsAt: new Date("2026-12-16T12:00:00.000Z"), endsAt: new Date("2026-12-20T12:00:00.000Z") }];
    expect(handoverEndsAtAfterHoldingCheck(assignId, aEnds, reanchored, held)).toEqual(aEnds);
    expect(handoverEndsAtAfterHoldingCheck(assignId, aEnds, reanchored, [])).toEqual(reanchored);
  });

  it("extendFleetCar:567 refuses added weeks when a rental hold overlaps the extension window", async () => {
    const assignment: DriverCarAssignment = {
      id: assignId,
      carId: "car-1",
      driverUserId: "drv-1",
      status: "active",
      startsAt: new Date("2026-12-01T12:00:00.000Z"),
      endsAt: aEnds,
      weeks: 2,
      weeklyRent: "260.00",
    } as DriverCarAssignment;

    holdingBookingsMock.mockResolvedValue([
      { id: "rent-2", startsAt: new Date("2026-12-18T12:00:00.000Z"), endsAt: new Date("2026-12-21T12:00:00.000Z") },
    ]);

    txMock.select
      .mockReturnValueOnce(fromChain([assignment]))
      .mockReturnValueOnce(fromChain([{ id: "car-1" }]));

    await expect(extendFleetCar(assignId, 1)).rejects.toMatchObject({
      message: expect.stringMatching(/booked for some of those days/),
    });
    expect(holdingBookingsMock).toHaveBeenCalledWith("car-1", txMock);
  });

  it("listFleetCarsForDrivers:65 skips a fleet car when a hold overlaps the browse window", async () => {
    const car = fleetCar();
    const window = { startsAt: new Date("2026-12-11T10:00:00.000Z"), endsAt: new Date("2026-12-12T10:00:00.000Z") };
    const hold = { id: "rent-1", startsAt: new Date("2026-12-10T10:00:00.000Z"), endsAt: new Date("2026-12-13T10:00:00.000Z") };
    mockSelectOutside.mockReturnValue({
      from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([car]) }),
    });
    holdingBookingsMock.mockResolvedValue([hold]);
    const offered = await listFleetCarsForDrivers(window, new Date("2026-12-01T12:00:00.000Z"));
    expect(offered).toEqual([]);
  });

  beforeEach(() => {
    holdingBookingsMock.mockReset();
    txMock.select.mockReset();
    mockSelectOutside.mockReset();
  });
});