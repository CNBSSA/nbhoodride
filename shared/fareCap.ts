/**
 * Single fare cap used when quoting rides (estimateFare) and on the public rate card copy.
 * Applied to the standard subtotal first, then again after the vehicle-class multiplier.
 */
export const FARE_CAP_USD = 100;

/** Standard subtotal before vehicle multiplier — same rule as estimateFare and GPS metered fare. */
export function clampStandardSubtotal(subtotal: number, minimumFare: number): number {
  return Math.max(minimumFare, Math.min(FARE_CAP_USD, subtotal));
}

/** GPS/time metered subtotal before promo or rate discounts — unrounded (completeRide applies discounts then rounds). */
export function meteredGpsSubtotalBeforeDiscounts(
  rates: {
    baseFare: number;
    perMinuteRate: number;
    perMileRate: number;
    surgeAdjustment: number;
    minimumFare: number;
  },
  durationMinutes: number,
  distanceMiles: number,
): number {
  const raw =
    rates.baseFare +
    rates.perMinuteRate * durationMinutes +
    rates.perMileRate * distanceMiles +
    rates.surgeAdjustment;
  return clampStandardSubtotal(raw, rates.minimumFare);
}

/** Rounded metered fare for live stats displays (getRideStats). */
export function meteredGpsFareBeforeDiscounts(
  rates: Parameters<typeof meteredGpsSubtotalBeforeDiscounts>[0],
  durationMinutes: number,
  distanceMiles: number,
): number {
  return Math.round(meteredGpsSubtotalBeforeDiscounts(rates, durationMinutes, distanceMiles) * 100) / 100;
}