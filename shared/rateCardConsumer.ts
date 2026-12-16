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