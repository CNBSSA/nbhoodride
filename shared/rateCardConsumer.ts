import { FARE_CAP_USD, clampStandardSubtotal } from "./fareCap";
import type { PlatformRates } from "./platformRates";
import type { VehicleRateOptions } from "./vehicleTypes";
import { vehicleFareRuleSentence } from "./vehicleTypes";

/** vehiclePickerFareRuleLine — used by VehicleTypePicker (/api/fares/rates consumer). */
export function vehiclePickerFareRuleLine(
  rates?: (VehicleRateOptions & { vehicleRule?: string }) | null,
): string {
  return rates?.vehicleRule ?? vehicleFareRuleSentence(rates ?? {});
}

/** adminPricingPreviewFare — AdminDashboard PricingPanel example trip preview. */
export function adminPricingPreviewFare(form: Record<string, string>): string | null {
  const b = parseFloat(form.baseFare || "0");
  const pm = parseFloat(form.perMileRate || "0");
  const pmin = parseFloat(form.perMinuteRate || "0");
  const min = parseFloat(form.minimumFare || "0");
  const s = parseFloat(form.surgeAdjustment || "0");
  if ([b, pm, pmin, min, s].some((n) => !Number.isFinite(n))) return null;
  const raw = b + pm * 5 + pmin * 15 + s;
  return Math.max(raw, min).toFixed(2);
}

/**
 * Rough driver-card fare band on RiderDashboard (straight-line miles × road factor).
 * Uses the live platform card + FARE_CAP_USD; booking still uses POST /api/rides/calculate-fare.
 */
export function riderDashboardDriverCardFareBand(
  straightLineMiles: number,
  rates: Pick<
    PlatformRates,
    "baseFare" | "perMinuteRate" | "perMileRate" | "minimumFare" | "surgeAdjustment"
  >,
): string {
  const roadMiles = straightLineMiles * 1.3;
  const durationMinutes = Math.round((roadMiles / 25) * 60);
  const raw =
    rates.baseFare +
    rates.perMinuteRate * durationMinutes +
    rates.perMileRate * roadMiles +
    rates.surgeAdjustment;
  const total = clampStandardSubtotal(raw, rates.minimumFare);
  if (total <= 10) return `$${total.toFixed(2)}`;
  return `$${Math.max(rates.minimumFare, Math.round(total - 1))}-${Math.min(
    FARE_CAP_USD,
    Math.round(total + 1.5),
  )}`;
}

/** ActiveRideCard rate footnote — live minimum and cap from storage figures. */
export function activeRideRateFootnote(
  rates: Pick<PlatformRates, "baseFare" | "perMinuteRate" | "perMileRate" | "minimumFare">,
): string {
  return `Base $${Number(rates.baseFare).toFixed(2)} + $${Number(rates.perMinuteRate).toFixed(2)}/min + $${Number(
    rates.perMileRate,
  ).toFixed(2)}/mi ($${Number(rates.minimumFare).toFixed(2)} min, $${FARE_CAP_USD} max)`;
}