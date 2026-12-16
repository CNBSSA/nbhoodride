import { describe, expect, it, vi, beforeEach } from "vitest";
import { WEEK_MS } from "@shared/rental";
import type { DriverCarAssignment, RentalCar } from "@shared/schema";

process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://127.0.0.1:5432/pgride_test";

const holdingBookingsMock = vi.fn();
vi.mock("./cars", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./cars")>();
  return {
    ...orig,
    holdingBookings: (...args: unknown[]) => holdingBookingsMock(...args),
    verifiedPhotoList: vi.fn().mockResolvedValue(["/p1", "/p2", "/p3", "/p4"]),
  };
});

const mockSelectOutside = vi.fn();

const forUpdate = (rows: unknown) => ({ for: vi.fn().mockResolvedValue(rows) });
const whereChain = (rows: unknown) => ({ where: vi.fn().mockReturnValue(forUpdate(rows)), limit: vi.fn().mockResolvedValue(rows) });
const fromChain = (rows: unknown) => ({ from: vi.fn().mockReturnValue(whereChain(rows)) });

const txMock = {
  select: vi.fn(),
  update: vi.fn(),
};

const mockInsert = vi.fn();

vi.mock("../db", () => ({
  db: {
    select: (...args: unknown[]) => mockSelectOutside(...args),
    insert: (...args: unknown[]) => mockInsert(...args),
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
  earlyHandoverHoldingRefusal,
  extendFleetCar,
  handOverFleetCar,
  handoverEndsAtAfterHoldingCheck,
  listFleetCarsForDrivers,
  requestFleetCar,
} from "./drivers";
import { RentalError } from "./cars";
import { storage } from "../storage";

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

  it("requestFleetCar:118 refuses when a rental hold overlaps the quoted weeks", async () => {
    mockInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([{ id: "new-req" }]) }),
    });
    const now = new Date("2026-12-01T12:00:00.000Z");
    vi.mocked(storage.getDriverProfile).mockResolvedValue({
      approvalStatus: "approved",
      isSuspended: false,
      licenseImageUrl: "/lic.jpg",
    } as any);
    const car = fleetCar();
    const noOpen = vi.fn().mockResolvedValue([]);
    const offerCar = vi.fn().mockResolvedValue([car]);
    mockSelectOutside
      .mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where: vi.fn().mockReturnValue({ limit: noOpen }) }) })
      .mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([car]) }) });
    holdingBookingsMock.mockResolvedValue([
      { id: "rent-hold", startsAt: new Date("2026-12-14T12:00:00.000Z"), endsAt: new Date("2026-12-16T12:00:00.000Z") },
    ]);
    await expect(
      requestFleetCar("drv-1", { carId: car.id, startsAt: "2026-12-15T12:00:00.000Z", weeks: 2 }, now),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/already out for some of those days/),
      status: 409,
    });
    expect(holdingBookingsMock).toHaveBeenCalledWith(car.id);
  });

  it("handOverFleetCar:438 earlyHandoverHoldingRefusal blocks overlap before driver start", () => {
    const assignId = "asgn-early";
    const now = new Date("2026-12-01T12:00:00.000Z");
    const startsAt = new Date("2026-12-20T12:00:00.000Z");
    expect(() =>
      earlyHandoverHoldingRefusal(assignId, now, startsAt, [
        { id: "rent-block", startsAt: new Date("2026-11-28T12:00:00.000Z"), endsAt: new Date("2026-12-10T12:00:00.000Z") },
      ]),
    ).toThrow(/booked before this driver's start/);
    expect(() => earlyHandoverHoldingRefusal(assignId, startsAt, startsAt, [])).not.toThrow();
  });

  it("handOverFleetCar:438 refuses early hand-over when a rental blocks now until driver start", async () => {
    const assignId = "asgn-early";
    const startsAt = new Date("2026-12-20T12:00:00.000Z");
    const now = new Date("2026-12-01T12:00:00.000Z");
    const assignment: DriverCarAssignment = {
      id: assignId,
      carId: "car-1",
      driverUserId: "drv-1",
      status: "assigned",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 2 * WEEK_MS),
      weeks: 2,
      weeklyRent: "260.00",
    } as DriverCarAssignment;
    vi.mocked(storage.getDriverProfile).mockResolvedValue({ id: "prof-1" } as any);
    const emptyLimit = vi.fn().mockResolvedValue([]);
    const car = fleetCar();
    mockSelectOutside
      .mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([assignment]) }) })
      .mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([car]) }) })
      .mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where: vi.fn().mockReturnValue({ limit: emptyLimit }) }) })
      .mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where: vi.fn().mockReturnValue({ limit: emptyLimit }) }) })
      .mockReturnValueOnce({ from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([{ off: null, on: null }]) }) });
    holdingBookingsMock.mockResolvedValue([
      { id: "rent-block", startsAt: new Date("2026-11-28T12:00:00.000Z"), endsAt: new Date("2026-12-10T12:00:00.000Z") },
    ]);
    await expect(
      handOverFleetCar(assignId, "admin-1", { odometer: 10_000, photos: ["/a", "/b", "/c", "/d"] }, now),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/booked before this driver's start/),
      status: 409,
    });
    expect(holdingBookingsMock).toHaveBeenCalledWith(car.id);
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
    mockInsert.mockReset();
  });
});