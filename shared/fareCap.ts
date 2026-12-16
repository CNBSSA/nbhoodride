/**
 * Single fare cap used when quoting rides (estimateFare) and on the public rate card copy.
 * Applied to the standard subtotal first, then again after the vehicle-class multiplier.
 */
export const FARE_CAP_USD = 100;

/** Standard subtotal before vehicle multiplier — same rule as estimateFare and GPS metered fare. */
export function clampStandardSubtotal(subtotal: number, minimumFare: number): number {
  return Math.max(minimumFare, Math.min(FARE_CAP_USD, subtotal));
}

/** GPS/time metered fare before promo or rate discounts (completeRide + getRideStats). */
export function meteredGpsFareBeforeDiscounts(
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
  return Math.round(clampStandardSubtotal(raw, rates.minimumFare) * 100) / 100;
}