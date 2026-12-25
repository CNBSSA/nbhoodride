/**
 * WO #11156 — private owner Send to PG Ride to check must refuse incomplete
 * photos/papers before insert and before ops alert.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const { insertReturning, insertValues, insertMock } = vi.hoisted(() => {
  const insertReturning = vi.fn();
  const insertValues = vi.fn(() => ({ returning: insertReturning }));
  const insertMock = vi.fn(() => ({ values: insertValues }));
  return { insertReturning, insertValues, insertMock };
});

vi.mock("../db", () => ({ db: { insert: insertMock } }));

vi.mock("./cars", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./cars")>();
  return { ...actual, carFields: vi.fn() };
});

vi.mock("../rideWorkflowService", () => ({
  riderBookingBlock: vi.fn(async () => null),
}));

vi.mock("../telegramOps", () => ({
  opsAlert: vi.fn(),
  formatOpsAlert: vi.fn((title: string, rows: unknown) => `${title} ${JSON.stringify(rows)}`),
}));

vi.mock("../storage", () => ({
  storage: {
    getUser: vi.fn(async () => ({ firstName: "Ola", lastName: "Owner" })),
  },
}));

import { riderBookingBlock } from "../rideWorkflowService";
import { opsAlert } from "../telegramOps";
import { carFields, RentalError } from "./cars";
import { createOwnerCar } from "./owners";

const bareBody = {
  make: "Honda",
  model: "Accord",
  year: 2023,
  color: "Black",
  licensePlate: "OWN9999",
  dailyPrice: 60,
};

const fourPhotos = ["/a", "/b", "/c", "/d"];
const fourPapers = {
  registrationDocUrl: "/r",
  insuranceDocUrl: "/i",
  inspectionDocUrl: "/in",
  ownershipDocUrl: "/o",
};

beforeEach(() => {
  insertMock.mockClear();
  insertValues.mockClear();
  insertReturning.mockClear();
  vi.mocked(opsAlert).mockClear();
  vi.mocked(riderBookingBlock).mockResolvedValue(null);
  vi.mocked(carFields).mockReset();
  insertReturning.mockResolvedValue([{ id: "car-new", year: 2023, make: "Honda", model: "Accord", licensePlate: "OWN9999" }]);
});

describe("createOwnerCar (WO #11156)", () => {
  it("repro: bare submit is refused with every missing photo and paper named", async () => {
    vi.mocked(carFields).mockResolvedValue({ ...bareBody, photos: [] });
    const err = await createOwnerCar("owner-user", bareBody).catch((e) => e as RentalError);
    expect(err).toBeInstanceOf(RentalError);
    expect(err.problems?.length).toBe(5);
    expect(err.problems?.some((p) => /At least 4 photos/.test(p))).toBe(true);
    expect(err.problems).toContain("A photo of the registration card is missing.");
    expect(err.problems).toContain("A photo of the insurance card is missing.");
    expect(err.problems).toContain("A photo of the inspection certificate is missing.");
    expect(err.problems).toContain("A photo of the proof of ownership or the owner's permission is missing.");
    expect(insertMock).not.toHaveBeenCalled();
    expect(opsAlert).not.toHaveBeenCalled();
  });

  it("3 distinct photos refused; duplicate paths count once", async () => {
    vi.mocked(carFields).mockResolvedValue({ ...bareBody, photos: ["/a", "/b", "/c", "/c"], ...fourPapers });
    const err = await createOwnerCar("owner-user", bareBody).catch((e) => e as RentalError);
    expect(err.problems?.join(" ")).toMatch(/At least 4 photos/);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("each paper missing separately", async () => {
    const base = { ...bareBody, photos: fourPhotos };
    for (const omit of ["registrationDocUrl", "insuranceDocUrl", "inspectionDocUrl", "ownershipDocUrl"] as const) {
      vi.mocked(carFields).mockResolvedValue({ ...base, ...fourPapers, [omit]: null });
      const err = await createOwnerCar("owner-user", bareBody).catch((e) => e as RentalError);
      expect(err.problems?.length).toBe(1);
      expect(insertMock).not.toHaveBeenCalled();
      insertMock.mockClear();
    }
  });

  it("complete specimen inserts and pages ops", async () => {
    vi.mocked(carFields).mockResolvedValue({ ...bareBody, photos: fourPhotos, ...fourPapers });
    const car = await createOwnerCar("owner-user", bareBody);
    expect(car.id).toBe("car-new");
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(opsAlert).toHaveBeenCalledTimes(1);
  });
});