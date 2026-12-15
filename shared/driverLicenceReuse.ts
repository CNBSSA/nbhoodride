/**
 * Work #11376 — when may an approved driver's own licence supply a public
 * rental without a second upload?
 *
 * Chairman 14 Dec 2026: upload only is waived; the licence remains compulsory.
 * Age, tenure, expiry-through-rental and driving-record clearance stay hard
 * checks elsewhere (shared/rental.ts renterProblems / drivingRecordCurrent).
 * Ownership and content-type of the stored file are checked on the server
 * (verifiedStorePath); this module only gates approval / suspension / presence
 * and the path shape a usable image must have.
 */

const DB_UPLOAD = /^\/api\/objects\/db-upload\/([0-9a-f-]{36})$/i;

export const DRIVER_LICENCE_REUPLOAD_MESSAGE =
  "Your driving licence photo on file cannot be used for a rental. Upload a clear photo or PDF of your licence.";

export type DriverProfileLicenceFields = {
  approvalStatus?: string | null;
  isSuspended?: boolean | null;
  licenseImageUrl?: string | null;
  licenseNumber?: string | null;
};

export type DriverLicenceReuseGate =
  | { eligible: false; reason: "no_profile" | "unapproved" | "suspended" | "no_image" }
  | { eligible: true; imageRaw: string; licenceNumber: string | null };

/** Normalise a stored-object path; null when it is not PG Ride's own db-upload shape. */
export function dbUploadLicencePath(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  let pathname: string;
  try {
    pathname = new URL(text, "http://pgride.local").pathname;
  } catch {
    return null;
  }
  const m = DB_UPLOAD.exec(pathname);
  if (!m) return null;
  return `/api/objects/db-upload/${m[1]}`;
}

/** Licence number shape used by rental renters (A–Z, 0–9, hyphen; 4–20). */
export function usableLicenceNumber(raw: unknown): string | null {
  // Refuse overlong input outright — never truncate then validate (Keith Gate 1).
  const n = String(raw ?? "").trim().toUpperCase();
  if (n.length > 20) return null;
  return /^[A-Z0-9-]{4,20}$/.test(n) ? n : null;
}

/**
 * Pure gate: approved, not suspended, and a non-empty licence image string.
 * Callers must still prove ownership and photo/PDF shape before reuse.
 */
export function driverLicenceReuseEligibility(
  profile: DriverProfileLicenceFields | null | undefined,
): DriverLicenceReuseGate {
  if (profile == null) return { eligible: false, reason: "no_profile" };
  const p = profile;
  if (p.approvalStatus !== "approved") return { eligible: false, reason: "unapproved" };
  if (p.isSuspended) return { eligible: false, reason: "suspended" };
  const imageRaw = String(p.licenseImageUrl ?? "").trim();
  if (!imageRaw) return { eligible: false, reason: "no_image" };
  return {
    eligible: true,
    imageRaw,
    licenceNumber: usableLicenceNumber(p.licenseNumber),
  };
}

/** Path shape alone — a legacy/arbitrary string is not reusable without re-upload. */
export function driverLicenceImagePathUsable(raw: unknown): boolean {
  return dbUploadLicencePath(raw) !== null;
}
