/**
 * Work #11376 — approved-driver licence reuse through saveRenterFacts and
 * renterSelfPayload. DB is stubbed (including stored_objects so the real
 * verifiedStorePath can look rows up); ./cars is NOT mocked — ownership and
 * content-type legs exercise production verifiedStorePath. Journey 76 covers
 * the HTTP doors in CI.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRIVER_LICENCE_REUPLOAD_MESSAGE } from "@shared/driverLicenceReuse";

const LICENCE_PATH = "/api/objects/db-upload/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OTHER_PATH = "/api/objects/db-upload/ffffffff-ffff-4fff-8fff-ffffffffffff";
const FOREIGN_PATH = "/api/objects/db-upload/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PDF_PATH = "/api/objects/db-upload/cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const BAD_TYPE_PATH = "/api/objects/db-upload/dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const state = vi.hoisted(() => ({
  renterRows: [] as any[],
  profile: null as any,
  /** path → { ownerUserId, contentType } — fed to the real verifiedStorePath via stored_objects. */
  objects: {} as Record<string, { ownerUserId: string; contentType: string }>,
  /** When set, db.select for driver_profiles throws this (non-rental) error. */
  dbBoom: null as Error | null,
}));

/** Pull a UUID Param out of a drizzle eq(...) SQL condition. */
function eqStringParam(condition: any): string | null {
  const chunks = condition?.queryChunks;
  if (!Array.isArray(chunks)) return null;
  for (const c of chunks) {
    if (c && typeof c === "object" && typeof c.value === "string" && /^[0-9a-f-]{36}$/i.test(c.value)) {
      return c.value.toLowerCase();
    }
  }
  return null;
}

function objectIdFromPath(path: string): string | null {
  const m = /^\/api\/objects\/db-upload\/([0-9a-f-]{36})$/i.exec(path);
  return m ? m[1].toLowerCase() : null;
}

function storedObjectRows(filterId: string | null) {
  const rows = Object.entries(state.objects).map(([path, obj]) => {
    const id = objectIdFromPath(path);
    return id ? { id, ownerUserId: obj.ownerUserId, contentType: obj.contentType } : null;
  }).filter(Boolean) as Array<{ id: string; ownerUserId: string; contentType: string }>;
  if (filterId) return rows.filter((r) => r.id === filterId);
  return rows;
}

vi.mock("../db", () => {
  const rowsFor = (tableName: string) => {
    if (tableName === "driver_profiles") return state.profile ? [state.profile] : [];
    if (tableName === "rental_renters") return state.renterRows;
    if (tableName === "stored_objects") return storedObjectRows(null);
    return [];
  };
  const selectFrom = (tableName: string) => {
    const makeTerminal = (filterId: string | null = null) => {
      if (state.dbBoom && tableName === "driver_profiles") {
        const boom: any = {
          limit: async () => { throw state.dbBoom!; },
          orderBy: () => boom,
          innerJoin: () => boom,
          then: (onFulfilled: any, onRejected: any) =>
            Promise.resolve().then(() => { throw state.dbBoom!; }).then(onFulfilled, onRejected),
        };
        return boom;
      }
      const rows = tableName === "stored_objects" ? storedObjectRows(filterId) : rowsFor(tableName);
      const out: any = Promise.resolve(rows);
      out.limit = async () => rows;
      out.orderBy = () => out;
      out.innerJoin = () => out;
      return out;
    };
    const chain: any = {
      where: (condition?: any) => makeTerminal(tableName === "stored_objects" ? eqStringParam(condition) : null),
      limit: async () => {
        if (state.dbBoom && tableName === "driver_profiles") throw state.dbBoom;
        return rowsFor(tableName);
      },
      orderBy: () => chain,
      innerJoin: () => chain,
    };
    return chain;
  };
  const tableNameOf = (table: any): string => {
    const keys = table ? Object.keys(table) : [];
    if (keys.includes("dataBase64") || (keys.includes("contentType") && keys.includes("sizeBytes"))) {
      return "stored_objects";
    }
    if (keys.includes("licenseImageUrl") || keys.includes("approvalStatus") || table?.approvalStatus || table?.licenseImageUrl) {
      return "driver_profiles";
    }
    return "rental_renters";
  };
  return {
    db: {
      select: () => ({
        from: (table: any) => selectFrom(tableNameOf(table)),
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

// Real RentalError + verifiedStorePath (DB stub serves stored_objects). Do not
// mirror-stub verifiedStorePath — ownership/content-type must bite the real path.
const { saveRenterFacts, renterSelfPayload, resolveReusableDriverLicence, renterSelfView } = await import("./renters");
const { RentalError } = await import("./cars");

const facts = {
  dateOfBirth: "1990-01-15",
  licenceIssuedOn: "2010-03-01",
  licenceExpiresOn: "2035-01-15",
};

function seedOwnedLicence(owner = "driver-1", path = LICENCE_PATH, contentType = "image/png") {
  state.objects[path] = { ownerUserId: owner, contentType };
}

beforeEach(() => {
  state.renterRows = [];
  state.profile = null;
  state.dbBoom = null;
  state.objects = {};
  seedOwnedLicence("driver-1", LICENCE_PATH, "image/png");
  seedOwnedLicence("rider-1", OTHER_PATH, "image/png");
  seedOwnedLicence("other-user", FOREIGN_PATH, "image/png");
  seedOwnedLicence("driver-1", PDF_PATH, "application/pdf");
  seedOwnedLicence("driver-1", BAD_TYPE_PATH, "text/html");
});

describe("resolveReusableDriverLicence", () => {
  it("returns null for ordinary riders (no driver profile)", async () => {
    expect(await resolveReusableDriverLicence("rider-1")).toBeNull();
  });

  it("returns null when suspended or unapproved or no image", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: true, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1111" };
    expect(await resolveReusableDriverLicence("d1")).toBeNull();
    state.profile = { approvalStatus: "pending", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1111" };
    expect(await resolveReusableDriverLicence("d1")).toBeNull();
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: "", licenseNumber: "D1111" };
    expect(await resolveReusableDriverLicence("d1")).toBeNull();
  });

  it("reuses an approved driver's owned db-upload image", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "d987654321" };
    await expect(resolveReusableDriverLicence("driver-1")).resolves.toEqual({
      licenceImageUrl: LICENCE_PATH,
      licenceNumber: "D987654321",
    });
  });

  it("reuses a PDF licence when content-type is application/pdf", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: PDF_PATH, licenseNumber: "DPDF1" };
    await expect(resolveReusableDriverLicence("driver-1")).resolves.toEqual({
      licenceImageUrl: PDF_PATH,
      licenceNumber: "DPDF1",
    });
  });

  it("names a re-upload when the profile image is legacy/arbitrary (not malformed ownership)", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: "https://cdn.example/licence.jpg", licenseNumber: "D1111" };
    await expect(resolveReusableDriverLicence("driver-1")).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
      status: 400,
    });
  });

  it("names a re-upload when a valid foreign-owned db-upload fails ownership (not shape)", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: FOREIGN_PATH, licenseNumber: "D1111" };
    await expect(resolveReusableDriverLicence("driver-1")).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
      status: 403,
    });
  });

  it("names a re-upload when content type is wrong (HTML stored as licence)", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: BAD_TYPE_PATH, licenseNumber: "D1111" };
    await expect(resolveReusableDriverLicence("driver-1")).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
      status: 400,
    });
  });

  it("propagates a non-rental database error", async () => {
    state.dbBoom = new Error("ECONNREFUSED postgres");
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1111" };
    await expect(resolveReusableDriverLicence("driver-1")).rejects.toThrow(/ECONNREFUSED postgres/);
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

  it("still collects missing DOB once", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D987654321" };
    await expect(saveRenterFacts("driver-1", {
      licenceIssuedOn: "2010-03-01", licenceExpiresOn: "2035-01-15",
    })).rejects.toMatchObject({ message: expect.stringMatching(/date of birth/i) });
  });

  it("still collects missing issued once", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D987654321" };
    await expect(saveRenterFacts("driver-1", {
      dateOfBirth: "1990-01-15", licenceExpiresOn: "2035-01-15",
    })).rejects.toMatchObject({ message: expect.stringMatching(/first issued/i) });
  });

  it("still collects missing expiry once", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D987654321" };
    await expect(saveRenterFacts("driver-1", {
      dateOfBirth: "1990-01-15", licenceIssuedOn: "2010-03-01",
    })).rejects.toMatchObject({ message: expect.stringMatching(/licence expires/i) });
  });

  it("overlong licence number is refused (not truncated then accepted)", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "ABCD1234567890EFGHIJ1" };
    await expect(saveRenterFacts("driver-1", { ...facts })).rejects.toMatchObject({
      message: expect.stringMatching(/licence number/i),
    });
  });

  it("suspended and unapproved keep the normal upload refusal", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: true, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1234" };
    await expect(saveRenterFacts("driver-1", { ...facts, licenceNumber: "D1234" })).rejects.toMatchObject({
      message: expect.stringMatching(/licence photo did not upload/i),
    });
    state.profile = { approvalStatus: "rejected", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1234" };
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

  it("foreign-owned valid db-upload is a named re-upload for ownership", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: FOREIGN_PATH, licenseNumber: "D9999" };
    await expect(saveRenterFacts("driver-1", { ...facts })).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
      status: 403,
    });
  });

  it("wrong content-type on an owned db-upload is a named re-upload", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: BAD_TYPE_PATH, licenseNumber: "D9999" };
    await expect(saveRenterFacts("driver-1", { ...facts })).rejects.toMatchObject({
      message: DRIVER_LICENCE_REUPLOAD_MESSAGE,
      status: 400,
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

  it("unusable licence RentalError is swallowed on me (no image); booking names it", async () => {
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: "https://cdn.example/legacy.jpg", licenseNumber: "D1" };
    const me = await renterSelfPayload("driver-1");
    expect(me).toBeNull();
  });

  it("non-rental database error propagates from renterSelfPayload (never swallowed)", async () => {
    state.dbBoom = new Error("ECONNREFUSED postgres");
    state.profile = { approvalStatus: "approved", isSuspended: false, licenseImageUrl: LICENCE_PATH, licenseNumber: "D1111" };
    await expect(renterSelfPayload("driver-1")).rejects.toThrow(/ECONNREFUSED postgres/);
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
