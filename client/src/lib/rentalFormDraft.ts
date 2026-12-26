/**
 * WO #11375 Gate 1: keep rental / fleet-request form facts across card-setup
 * without putting licence or personal data in the URL. Dates/car id may travel
 * in ?from=&to=&car=; typed facts live here until request succeeds or the draft ages out.
 */

const RENT_KEY = "pgride:rent-request-draft";
const FLEET_KEY = "pgride:fleet-request-draft";

export type RentRequestDraft = {
  carId: string;
  licenceNumber: string;
  licenceImageUrl: string;
  dateOfBirth: string;
  licenceIssuedOn: string;
  licenceExpiresOn: string;
  savedAt: number;
};

export type FleetRequestDraft = {
  from: string;
  weeks: string;
  fromEarnings: boolean;
  open: boolean;
  /** Car ticked before card-setup so return restores the same Ask (WO #11375 cure 2). */
  carId?: string;
  savedAt: number;
};

const MAX_AGE_MS = 6 * 60 * 60_000;

function readJson<T>(key: string): T | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / private mode — form still works without persistence */
  }
}

function clearKey(key: string) {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function saveRentRequestDraft(draft: Omit<RentRequestDraft, "savedAt">) {
  writeJson(RENT_KEY, { ...draft, savedAt: Date.now() });
}

export function loadRentRequestDraft(carId: string): RentRequestDraft | null {
  const d = readJson<RentRequestDraft>(RENT_KEY);
  if (!d || d.carId !== carId) return null;
  if (!d.savedAt || Date.now() - d.savedAt > MAX_AGE_MS) {
    clearKey(RENT_KEY);
    return null;
  }
  return d;
}

export function clearRentRequestDraft() {
  clearKey(RENT_KEY);
}

export function saveFleetRequestDraft(draft: Omit<FleetRequestDraft, "savedAt">) {
  writeJson(FLEET_KEY, { ...draft, savedAt: Date.now() });
}

export function loadFleetRequestDraft(): FleetRequestDraft | null {
  const d = readJson<FleetRequestDraft>(FLEET_KEY);
  if (!d?.savedAt || Date.now() - d.savedAt > MAX_AGE_MS) {
    clearKey(FLEET_KEY);
    return null;
  }
  return d;
}

export function clearFleetRequestDraft() {
  clearKey(FLEET_KEY);
}
