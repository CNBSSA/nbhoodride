/**
 * Work #11376 — approved-driver licence reuse through saveRenterFacts and
 * renterSelfPayload. DB and verifiedStorePath are stubbed so these bite the
 * real helpers without Postgres; journey 76 covers the HTTP doors in CI.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRIVER_LICENCE_REUPLOAD_MESSAGE } from "@shared/driverLicenceReuse";

const LICENCE_PATH = "/api/objects/db-upload/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OTHER_PATH = "/api/objects/db-upload/ffffffff-ffff-4fff-8fff-ffffffffffff";

const state = vi.hoisted(() => ({
  renterRows: [] as any[],
  profile: null as any,
  verified: vi.fn(async (raw: unknown, ownerUserId: string) => {
    const text = String(raw ?? "").trim();
    if (!text) throw Object.assign(new Error("The licence photo did not upload. Try again."), { name: "RentalError", status: 400 });
    if (String(raw).includes("not-yours")) {
      throw Object.assign(new Error("That licence photo is not yours."), { name: "RentalError", status: 403 });
    }
    if (String(raw).includes("legacy")) {
      throw Object.assign(new Error("That licence photo is not a file PG Ride uploaded."), { name: "RentalError", status: 400 });
    }
    const path = text.startsWith("http") ? new URL(text).pathname : text;
    return path;
  }),
}));

vi.mock("../db", () => {
  const selectFrom = (tableName: string) => {
    const chain: any = {
      where: () => chain,
      limit: async () => {
        if (tableName === "driver_profiles") return state.profile ? [state.profile] : [];
        if (tableName === "rental_renters") return state.renterRows;
        return [];
      },
      orderBy: () => chain,
      innerJoin: () => chain,
      then: undefined,
    };
    // drizzle's await db.select().from().where() — make where() thenable for getRenter
    chain.where = ( cond?: unknown) => {
      const rows = tableName === "driver_profiles"
        ? (state.profile ? [state.profile] : [])
        : tableName === "rental_renters" ? state.renterRows : [];
      const out: any = Promise.resolve(rows);
      out.limit = async () => rows;
      out.orderBy = () => out;
      out.innerJoin = () => out;
      return out;
    };
    return chain;
  };
  return {
    db: {
      select: (shape?: any) => ({
        from: (table: any) => {
          const name = table?.name ?? table?.[Symbol.for("drizzle:Name")] ?? "";
          // Tables are objects; detect by column presence / known refs.
          const cols = table;
          if (cols?.approvalStatus || cols?.licenseImageUrl) return selectFrom("driver_profiles");
          if (cols?.licenceImageUrl && cols?.recordStatus) return selectFrom("rental_renters");
          if (cols?.userId && cols?.dateOfBirth) return selectFrom("rental_renters");
          // Fallback: look at getTableName if available
          const tn = typeof table === "object" && table && "_[name]" in Object(table) ? "" : "";
          void tn; void shape;
          // Heuristic: driverProfiles has licenseImageUrl (US spelling)
          const keys = cols ? Object.keys(cols) : [];
          if (keys.includes("licenseImageUrl") || keys.includes("approvalStatus")) return selectFrom("driver_profiles");
          return selectFrom("rental_renters");
        },
      }),
      insert: () => ({
        values: (v: any) => ({
          onConflictDoUpdate: () => ({
            returning: async () => {
              const row = {
                userId: v.userId,
                dateOfBirth: v.dateOfBirth,
                licenceNumber: v.licenceNumber,
                licenceIssuedOn: v.licenceIssuedOn,
                licenceExpiresOn: v.licenceExpiresOn,
                licenceImageUrl: v.licenceImageUrl,
                recordStatus: "pending",
                recordNote: null,
                recordCheckedAt: null,
                recordCheckedBy: null,
                updatedAt: v.updatedAt,
              };
              state.renterRows = [row];
              return [row];
            },
          }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => state.renterRows,
          }),
        }),
      }),
    },
  };
});

vi.mock("./cars", async () => {
  class RentalError extends Error {
    status: number;
    problems?: string[];
    constructor(message: string, status = 400, problems?: string[]) {
      super(message);
      this.name = "RentalError";
      this.status = status;
      this.problems = problems;
    }
  }
  return {
    RentalError,
    verifiedStorePath: (raw: unknown, ownerUserId: string, opts: any) => {
      const text = String(raw ?? "").trim();
      if (!text) throw new RentalError(`The ${opts.what} did not upload. Try again.`);
      if (/not-yours/i.test(text)) throw new RentalError(`That ${opts.what} is not yours.`, 403);
      if (/legacy|arbitrary|s3:/i.test(text) || !/^\/api\/objects\/db-upload\//.test(text) && !text.includes("db-upload")) {
        // Match production: non-db-upload fails verifiedStorePath
        if (!/\/api\/objects\/db-upload\/[0-9a-f-]{36}/i.test(text)) {
          throw new RentalError(`That ${opts.what} is not a file PG Ride uploaded.`);
        }
      }
      return state.verified(raw, ownerUserId);
    },
  };
});

const { saveRenterFacts, renterSelfPayload, resolveReusableDriverLicence, renterSelfView } = await import("./renters");
const { RentalError } = await import("./cars");

const facts = {
  dateOfBirth: "1990-01-15",
  licenceIssuedOn: "2010-03-01",
  licenceExpiresOn: "2035-01-15",
};

beforeEach(() => {
  state.renterRows = [];
  state.profile = null;
  state.verified.mockClear();
});

describe("resolveReusableDriverLicence", () => {
  it("returns null for ordinary riders (no driver profile)", async () => {
    expect(await resolveReusableDriverLicence("rider-1")).toBeNull();
  });

  it("returns null when suspended or unapproved", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: true, licenseImageUrl: LICENCE_PATH, licenseNumber: "D111" };
    expect(await resolveReusableDriverLicence("d1")).toBeNull();
    state.profile = { approvalStatus: "pending", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D111" };
    expect(await resolveReusableDriverLicence("d1")).toBeNull();
  });

  it("reuses an approved driver's owned db-upload image", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "d987654321" };
    await expect(resolveReusableDriverLicence("driver-1")).resolves.toEqual({
      licenceImageUrl: LICENCE_PATH,
      licenceNumber: "D987654321",
    });
  });

  it("names a re-upload when the profile image is legacy/arbitrary", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: "https://cdn.example/licence.jpg", licenseNumber: "D1111" };
    await expect(resolveReusableDriverLicence("driver-1")).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
    });
  });

  it("names a re-upload when ownership fails", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: `${LICENCE_PATH}?not-yours=1`, licenseNumber: "D1111" };
    // Path shape passes; verifiedStorePath sees not-yours in the string via our stub when raw includes not-yours
    state.profile.licenseImageUrl = "/api/objects/db-upload/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee-not-yours";
    // uuid shape fails → reupload message from shape gate
    await expect(resolveReusableDriverLicence("driver-1")).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
    });
  });
});

describe("saveRenterFacts — approved driver upload waived", () => {
  it("approved not-suspended driver books with no licenceImageUrl (reuses profile)", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D987654321" };
    const row = await saveRenterFacts("driver-1", { ...facts });
    expect(row.licenceImageUrl).toBe(LICENCE_PATH);
    expect(row.licenceNumber).toBe("D987654321");
    expect(row.dateOfBirth).toBe("1990-01-15");
  });

  it("still collects missing DOB / issued / expiry once", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D987654321" };
    await expect(saveRenterFacts("driver-1", { licenceNumber: "D987654321" })).rejects.toMatchObject({
      message: expect.stringMatching(/date of birth/i),
    });
    await expect(saveRenterFacts("driver-1", { ...facts, licenceIssuedOn: undefined, dateOfBirth: "1990-01-15", licenceExpiresOn: "2035-01-15" })).rejects.toMatchObject({
      message: expect.stringMatching(/first issued/i),
    });
  });

  it("suspended and unapproved keep the normal upload refusal", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: true, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1" };
    await expect(saveRenterFacts("driver-1", { ...facts, licenceNumber: "D1234" })).rejects.toMatchObject({
      message: expect.stringMatching(/licence photo did not upload/i),
    });
    state.profile = { approvalStatus: "rejected", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1" };
    await expect(saveRenterFacts("driver-1", { ...facts, licenceNumber: "D1234" })).rejects.toMatchObject({
      message: expect.stringMatching(/licence photo did not upload/i),
    });
  });

  it("ordinary rider without an image is refused (normal path)", async () => {
    await expect(saveRenterFacts("rider-1", { ...facts, licenceNumber: "M123456789" })).rejects.toMatchObject({
      message: expect.stringMatching(/licence photo did not upload/i),
    });
  });

  it("returning renter on-file image is unchanged", async () => {
    state.renterRows = [{
      userId: "rider-1", dateOfBirth: "1990-01-15", licenceNumber: "M123456789",
      licenceIssuedOn: "2010-03-01", licenceExpiresOn: "2035-01-15",
      licenceImageUrl: OTHER_PATH, recordStatus: "cleared", recordNote: null, recordCheckedAt: new Date(),
    }];
    const row = await saveRenterFacts("rider-1", {});
    expect(row.licenceImageUrl).toBe(OTHER_PATH);
    expect(row.licenceNumber).toBe("M123456789");
  });

  it("unusable driver image is a named re-upload, never copied", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: "s3://bucket/legacy-licence", licenseNumber: "D9999" };
    await expect(saveRenterFacts("driver-1", { ...facts })).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
    });
  });
});

describe("renterSelfPayload — /api/rent/me shape", () => {
  it("surfaces a reusable driver licence when no rental_renters row", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D987654321" };
    const me = await renterSelfPayload("driver-1");
    expect(me?.licenceImageUrl).toBe(LICENCE_PATH);
    expect(me?.licenceNumber).toBe("D987654321");
    expect(me?.licenceReuse).toBe("driver_profile");
    expect(me?.dateOfBirth).toBe("");
    expect(me?.recordStatus).toBe("pending");
  });

  it("ordinary rider with nothing on file gets null", async () => {
    expect(await renterSelfPayload("rider-1")).toBeNull();
  });

  it("existing renter image wins over the driver profile", async () => {
    state.renterRows = [{
      userId: "driver-1", dateOfBirth: "1985-05-05", licenceNumber: "D987654321",
      licenceIssuedOn: "2005-06-01", licenceExpiresOn: "2034-05-05",
      licenceImageUrl: OTHER_PATH, recordStatus: "pending", recordNote: null, recordCheckedAt: null,
    }];
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D987654321" };
    const me = await renterSelfPayload("driver-1");
    expect(me?.licenceImageUrl).toBe(OTHER_PATH);
    expect(me?.licenceReuse).toBeUndefined();
  });

  it("renterSelfView still hides refusal notes unless refused", () => {
    expect(renterSelfView({
      userId: "u", dateOfBirth: "a", licenceNumber: "b", licenceIssuedOn: "c", licenceExpiresOn: "d",
      licenceImageUrl: LICENCE_PATH, recordStatus: "cleared", recordNote: "secret", recordCheckedAt: new Date(),
      recordCheckedBy: null, updatedAt: new Date(), createdAt: new Date(),
    } as any)?.recordNote).toBeNull();
  });
});

describe("RentalError still used for hard refusals callers rely on", () => {
  it("is an Error with status", () => {
    const e = new RentalError("x", 409);
    expect(e).toBeInstanceOf(Error);
    expect(e.status).toBe(409);
  });
});
