import type { PlatformRates } from "@shared/platformRates";
import { estimateFare } from "./rideWorkflowService";

/** JSON body for POST /api/rides/calculate-fare — uses estimateFare (FARE_CAP_USD + WELCOME_CREDIT). */
export function buildCalculateFareResponse(
  distance: number,
  duration: number,
  vehicleType: string,
  rates: PlatformRates,
  promoRidesRemaining: number,
) {
  const estimate = estimateFare(distance, duration, {
    rates,
    vehicleType,
    promoRidesRemaining,
  });

  return {
    baseFare: estimate.baseFare,
    timeCharge: estimate.timeCharge,
    distanceCharge: estimate.distanceCharge,
    surgeAdjustment: estimate.surgeAdjustment,
    subtotal: estimate.subtotal,
    total: estimate.total,
    promoDiscount: estimate.promoDiscount,
    promoRidesRemaining,
    totalAfterPromo: parseFloat(Math.max(0, estimate.total - estimate.promoDiscount).toFixed(2)),
    vehicleType: estimate.vehicleType,
    vehicleMultiplier: estimate.vehicleMultiplier,
    vehicleAdjustment: estimate.vehicleAdjustment,
    standardTotal: estimate.standardTotal,
    rates: {
      minimumFare: rates.minimumFare,
      baseFare: rates.baseFare,
      perMinuteRate: rates.perMinuteRate,
      perMileRate: rates.perMileRate,
      surgeAdjustment: rates.surgeAdjustment,
      xlMultiplier: rates.xlMultiplier,
      suvMultiplier: rates.suvMultiplier,
    },
    formula: estimate.formula,
  };
}