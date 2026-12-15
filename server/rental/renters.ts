/**
 * Renters: who may rent, and PG Ride's driving-record check (industry rules
 * adopted 2026-09-28; the rules themselves are in shared/rental.ts).
 *
 * A renter's facts — date of birth, licence number, issue and expiry dates,
 * licence photo — are kept on one row per person and reused between rentals.
 * A changed licence or date of birth sends the driving-record check back to
 * pending, so a clearance always belongs to the licence it was made on. Only
 * the desk records a check's result; no rental is confirmed without a
 * current clearance.
 *
 * Work #11376: an already approved, not-suspended driver with a usable own
 * licence image does not upload again for a public rental. Upload only is
 * waived; the licence remains compulsory. Missing date of birth, issued and
 * expiry are still collected once. Ownership and photo/PDF shape are checked
 * before any reuse; a legacy or arbitrary image is a named re-upload, never
 * copied blindly.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { driverProfiles, rentalBookings, rentalRenters, users, type RentalRenter } from "@shared/schema";
import { DRIVING_RECORD_STANDARD, DRIVING_RECORD_VALID_DAYS, dayOf, drivingRecordCurrent } from "@shared/rental";
import {
  DRIVER_LICENCE_REUPLOAD_MESSAGE,
  dbUploadLicencePath,
  driverLicenceReuseEligibility,
} from "@shared/driverLicenceReuse";
import { RentalError, verifiedStorePath } from "./cars";

const clean = (v: unknown, max = 80) => String(v ?? "").trim().slice(0, max);

export async function getRenter(userId: string): Promise<RentalRenter | null> {
  const [r] = await db.select().from(rentalRenters).where(eq(rentalRenters.userId, userId));
  return r ?? null;
}

/** What a renter sees of their own row (and, when reusable, a driver licence). */
export function renterSelfView(r: RentalRenter | null) {
  if (!r) return null;
  return {
    dateOfBirth: r.dateOfBirth, licenceNumber: r.licenceNumber, licenceIssuedOn: r.licenceIssuedOn, licenceExpiresOn: r.licenceExpiresOn,
    licenceImageUrl: r.licenceImageUrl, recordStatus: r.recordStatus, recordCheckedAt: r.recordCheckedAt,
    recordNote: r.recordStatus === "refused" ? r.recordNote : null,
  };
}

type SelfView = NonNullable<ReturnType<typeof renterSelfView>> & { licenceReuse?: "driver_profile" };

/**
 * Resolve a driver profile licence that may supply a rental image: approval,
 * not suspended, db-upload path shape, then ownership + content type.
 * Returns null on the normal upload path; throws a named re-upload when the
 * profile points at an image that cannot be used.
 */
export async function resolveReusableDriverLicence(userId: string): Promise<{ licenceImageUrl: string; licenceNumber: string | null } | null> {
  const [profile] = await db.select({
    approvalStatus: driverProfiles.approvalStatus,
    isSuspended: driverProfiles.isSuspended,
    licenseImageUrl: driverProfiles.licenseImageUrl,
    licenseNumber: driverProfiles.licenseNumber,
  }).from(driverProfiles).where(eq(driverProfiles.userId, userId)).limit(1);

  const gate = driverLicenceReuseEligibility(profile ?? null);
  if (!gate.eligible) return null;

  // Shape first: a legacy/arbitrary string never reaches verifiedStorePath's
  // generic "did not upload" wording — name the re-upload reason.
  if (!dbUploadLicencePath(gate.imageRaw)) {
    throw new RentalError(DRIVER_LICENCE_REUPLOAD_MESSAGE, 400);
  }
  try {
    const licenceImageUrl = await verifiedStorePath(gate.imageRaw, userId, { allowPdf: true, what: "licence photo" });
    return { licenceImageUrl, licenceNumber: gate.licenceNumber };
  } catch (err) {
    if (err instanceof RentalError) throw new RentalError(DRIVER_LICENCE_REUPLOAD_MESSAGE, err.status === 403 ? 403 : 400);
    throw err;
  }
}

/**
 * Payload for GET /api/rent/me: rental_renters on file, with an approved
 * driver's usable licence image/number filled in when the renter row has none.
 */
export async function renterSelfPayload(userId: string): Promise<SelfView | null> {
  const existing = await getRenter(userId);
  const view = renterSelfView(existing) as SelfView | null;
  if (view?.licenceImageUrl) return view;

  let reused: { licenceImageUrl: string; licenceNumber: string | null } | null = null;
  try {
    reused = await resolveReusableDriverLicence(userId);
  } catch (err) {
    // Named unusable-licence RentalError only: leave me without an image so the
    // UI asks for a re-upload; booking will name the reason via saveRenterFacts.
    // Database / non-rental errors must propagate (Keith Gate 1).
    if (err instanceof RentalError) return view;
    throw err;
  }
  if (!reused) return view;

  if (!view) {
    return {
      dateOfBirth: "",
      licenceNumber: reused.licenceNumber ?? "",
      licenceIssuedOn: "",
      licenceExpiresOn: "",
      licenceImageUrl: reused.licenceImageUrl,
      recordStatus: "pending",
      recordCheckedAt: null,
      recordNote: null,
      licenceReuse: "driver_profile",
    };
  }
  return {
    ...view,
    licenceImageUrl: reused.licenceImageUrl,
    licenceNumber: view.licenceNumber || reused.licenceNumber || "",
    licenceReuse: "driver_profile",
  };
}

/**
 * Save the facts a rental request carries. Each may be left out when it is
 * already on file. The licence photo must be the renter's own upload — or,
 * for an approved not-suspended driver, their already-verified driver
 * licence image (Work #11376).
 */
export async function saveRenterFacts(userId: string, body: any): Promise<RentalRenter> {
  const existing = await getRenter(userId);
  const numberRaw = clean(body?.licenceNumber, 20).toUpperCase();
  let reused: { licenceImageUrl: string; licenceNumber: string | null } | null = null;
  const needNumberFallback = !numberRaw && !existing?.licenceNumber;
  const imageRaw = clean(body?.licenceImageUrl, 600);
  const needImageFallback = !imageRaw && !existing?.licenceImageUrl;
  if (needNumberFallback || needImageFallback) {
    try {
      reused = await resolveReusableDriverLicence(userId);
    } catch (err) {
      // An unusable driver image only blocks when we needed that image. A
      // number-only fill must not strand a renter who already has a photo.
      if (needImageFallback) throw err;
      reused = null;
    }
  }

  const licenceNumber = numberRaw || existing?.licenceNumber || reused?.licenceNumber || "";
  if (!/^[A-Z0-9-]{4,20}$/.test(licenceNumber)) throw new RentalError("Enter your driving licence number as it is on the card.");

  let licenceImageUrl: string;
  if (imageRaw) {
    licenceImageUrl = existing && imageRaw === existing.licenceImageUrl
      ? imageRaw
      : await verifiedStorePath(imageRaw, userId, { allowPdf: true, what: "licence photo" });
  } else if (existing?.licenceImageUrl) {
    licenceImageUrl = existing.licenceImageUrl;
  } else if (reused?.licenceImageUrl) {
    licenceImageUrl = reused.licenceImageUrl;
  } else {
    // Ordinary path: first-time renter (or driver without a reusable image).
    licenceImageUrl = await verifiedStorePath("", userId, { what: "licence photo" });
  }

  const pick = (k: "dateOfBirth" | "licenceIssuedOn" | "licenceExpiresOn", words: string) => {
    const given = body?.[k];
    if (given === undefined || given === null || given === "") {
      if (existing?.[k]) return existing[k];
      throw new RentalError(`Enter ${words}.`);
    }
    const d = dayOf(given);
    if (!d) throw new RentalError(`Enter ${words} as a date.`);
    return d;
  };
  const dateOfBirth = pick("dateOfBirth", "your date of birth");
  const licenceIssuedOn = pick("licenceIssuedOn", "the date your licence was first issued");
  const licenceExpiresOn = pick("licenceExpiresOn", "the date your licence expires");
  const now = new Date();
  const changed = !existing || existing.licenceNumber !== licenceNumber || existing.dateOfBirth !== dateOfBirth
    || existing.licenceIssuedOn !== licenceIssuedOn || existing.licenceExpiresOn !== licenceExpiresOn;
  const facts = { dateOfBirth, licenceNumber, licenceIssuedOn, licenceExpiresOn, licenceImageUrl, updatedAt: now };
  // A new licence is a new check: the old clearance was made on the old one.
  const recheck = changed ? { recordStatus: "pending", recordNote: null, recordCheckedAt: null, recordCheckedBy: null } : {};
  const [row] = await db.insert(rentalRenters).values({ userId, ...facts, recordStatus: "pending" })
    .onConflictDoUpdate({ target: rentalRenters.userId, set: { ...facts, ...recheck } }).returning();
  return row;
}

/** Renters the desk has to check: pending, or cleared but lapsing, with a request waiting. */
export async function listRentersToCheck(now: Date = new Date()) {
  const rows = await db.select({ r: rentalRenters, u: users }).from(rentalRenters)
    .innerJoin(users, eq(users.id, rentalRenters.userId)).orderBy(desc(rentalRenters.updatedAt)).limit(200);
  const waiting = await db.select({ renterId: rentalBookings.renterId, startsAt: rentalBookings.startsAt }).from(rentalBookings)
    .where(inArray(rentalBookings.status, ["requested", "confirmed"]));
  const firstStart = new Map<string, Date>();
  for (const w of waiting) {
    const prev = firstStart.get(w.renterId);
    if (!prev || w.startsAt < prev) firstStart.set(w.renterId, w.startsAt);
  }
  return {
    standard: DRIVING_RECORD_STANDARD,
    validDays: DRIVING_RECORD_VALID_DAYS,
    renters: rows.map(({ r, u }) => {
      const nextStart = firstStart.get(r.userId) ?? null;
      return {
        userId: r.userId, name: `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email || r.userId,
        dateOfBirth: r.dateOfBirth, licenceNumber: r.licenceNumber, licenceIssuedOn: r.licenceIssuedOn, licenceExpiresOn: r.licenceExpiresOn,
        licenceImageUrl: r.licenceImageUrl, recordStatus: r.recordStatus, recordNote: r.recordNote, recordCheckedAt: r.recordCheckedAt,
        nextStart,
        needsCheck: r.recordStatus === "pending" || (!!nextStart && r.recordStatus === "cleared" && !drivingRecordCurrent(r, nextStart)),
      };
    }),
  };
}

/** The desk records the driving-record check: cleared, or refused with the reason the renter is shown. */
export async function recordDrivingRecord(userId: string, actorId: string, body: any): Promise<RentalRenter> {
  const result = body?.result === "cleared" ? "cleared" : body?.result === "refused" ? "refused" : null;
  if (!result) throw new RentalError("Record the check as cleared or refused.");
  const note = clean(body?.note, 300);
  if (result === "refused" && !note) throw new RentalError("Say why the record does not clear: the renter is shown it.");
  const [row] = await db.update(rentalRenters).set({
    recordStatus: result, recordNote: note || null, recordCheckedAt: new Date(), recordCheckedBy: actorId, updatedAt: new Date(),
  }).where(eq(rentalRenters.userId, userId)).returning();
  if (!row) throw new RentalError("Renter not found.", 404);
  if (result === "refused") {
    // Nothing waiting on this licence is confirmed after a refusal.
    await db.update(rentalBookings).set({ status: "declined", cancelReason: `Driving record: ${note}`, updatedAt: new Date() })
      .where(and(eq(rentalBookings.renterId, userId), eq(rentalBookings.status, "requested")));
  }
  return row;
}
