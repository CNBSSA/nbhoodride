/**
 * WO #11156 — carFields owner-upload verification before createOwnerCar gate.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const selectMock = vi.fn();

vi.mock("../db", () => ({
  db: {
    select: (...args: unknown[]) => selectMock(...args),
  },
}));

import { RentalError, carFields } from "./cars";

const ownerId = "owner-a11156";
const otherId = "driver-b11156";

beforeEach(() => {
  selectMock.mockReset();
});

function mockObject(ownerUserId: string, contentType: string) {
  selectMock.mockReturnValueOnce({
    from: () => ({
      where: () => Promise.resolve([{ id: "obj-1", ownerUserId, contentType }]),
    }),
  });
}

describe("carFields owner uploads (WO #11156)", () => {
  it("foreign photo is 403 with not-yours message", async () => {
    mockObject(otherId, "image/png");
    const err = await carFields({ photos: ["/api/objects/db-upload/00000000-0000-4000-8000-000000000001"] }, ownerId).catch((e) => e as RentalError);
    expect(err).toBeInstanceOf(RentalError);
    expect(err.status).toBe(403);
    expect(err.message).toMatch(/not yours/i);
  });

  it("foreign paper is 403 with not-yours message", async () => {
    mockObject(otherId, "application/pdf");
    const err = await carFields(
      { registrationDocUrl: "/api/objects/db-upload/00000000-0000-4000-8000-000000000002" },
      ownerId,
    ).catch((e) => e as RentalError);
    expect(err.status).toBe(403);
    expect(err.message).toMatch(/not yours/i);
  });

  it("wrong path shape is 400 before store lookup", async () => {
    const err = await carFields({ registrationDocUrl: "https://evil.example/x.jpg" }, ownerId).catch((e) => e as RentalError);
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/not a file PG Ride uploaded/i);
    expect(selectMock).not.toHaveBeenCalled();
  });

  it("owner upload with wrong content type (PDF as car photo) is 400", async () => {
    mockObject(ownerId, "application/pdf");
    const err = await carFields(
      { photos: ["/api/objects/db-upload/00000000-0000-4000-8000-000000000099"] },
      ownerId,
    ).catch((e) => e as RentalError);
    expect(err).toBeInstanceOf(RentalError);
    expect(err.status).toBe(400);
    expect(err.message).toMatch(/must be a photo/i);
  });
});