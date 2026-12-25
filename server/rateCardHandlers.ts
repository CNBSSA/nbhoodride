import { FARE_CAP_USD } from "@shared/fareCap";
import type { PlatformRates } from "@shared/platformRates";
import { vehicleFareRuleSentence, validateVehicleTypeInput } from "@shared/vehicleTypes";
import { buildCalculateFareResponse } from "./calculateFareApi";
import {
  buildRideReceipt,
  estimateFare,
  ACCEPTANCE_TIMEOUT_SECONDS,
  MAX_ASSIGNMENT_ATTEMPTS,
} from "./rideWorkflowService";
import type { Ride } from "@shared/schema";

export const DRIVER_RATE_CARD_CENTRALLY_SET_MESSAGE =
  "Fares are set centrally by PG Ride and can't be changed per driver.";

export function buildFaresRatesJson(rates: PlatformRates) {
  return { ...rates, vehicleRule: vehicleFareRuleSentence(rates) };
}

export function buildDriverRateCardJson(userId: string, rates: PlatformRates) {
  return {
    driverId: userId,
    minimumFare: rates.minimumFare.toFixed(2),
    baseFare: rates.baseFare.toFixed(2),
    perMinuteRate: rates.perMinuteRate.toFixed(4),
    perMileRate: rates.perMileRate.toFixed(4),
    surgeAdjustment: rates.surgeAdjustment.toFixed(2),
    centrallySet: true,
  };
}

export function buildPublicDriverRateCardJson(driverId: string, rates: PlatformRates) {
  return {
    driverId,
    minimumFare: rates.minimumFare.toFixed(2),
    baseFare: rates.baseFare.toFixed(2),
    perMinuteRate: rates.perMinuteRate.toFixed(4),
    perMileRate: rates.perMileRate.toFixed(4),
    surgeAdjustment: rates.surgeAdjustment.toFixed(2),
    centrallySet: true,
  };
}

export function buildAdminRateCardJson(card: unknown, rates: PlatformRates) {
  return { card: card ?? null, rates };
}

const ADMIN_RATE_BOUNDS: Record<string, { min: number; max: number }> = {
  minimumFare: { min: 0, max: FARE_CAP_USD },
  baseFare: { min: 0, max: FARE_CAP_USD },
  perMileRate: { min: 0, max: 50 },
  perMinuteRate: { min: 0, max: 20 },
  surgeAdjustment: { min: -50, max: 50 },
  xlMultiplier: { min: 1, max: 5 },
  suvMultiplier: { min: 1, max: 5 },
};

export function adminRateCardFieldError(field: string, value: number): string | null {
  const b = ADMIN_RATE_BOUNDS[field];
  if (!b) return null;
  if (!Number.isFinite(value) || value < b.min || value > b.max) {
    return `${field} must be a number between ${b.min} and ${b.max}.`;
  }
  return null;
}

export function parseAdminRateCardBody(body: Record<string, unknown>) {
  const num = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number(v));
  return {
    minimumFare: num(body.minimumFare),
    baseFare: num(body.baseFare),
    perMinuteRate: num(body.perMinuteRate),
    perMileRate: num(body.perMileRate),
    surgeAdjustment: num(body.surgeAdjustment),
    xlMultiplier: num(body.xlMultiplier),
    suvMultiplier: num(body.suvMultiplier),
  };
}

export function adminRateCardPatchFromFields(fields: ReturnType<typeof parseAdminRateCardBody>) {
  const patch: Record<string, string> = {};
  if (fields.minimumFare !== undefined) patch.minimumFare = fields.minimumFare.toFixed(2);
  if (fields.baseFare !== undefined) patch.baseFare = fields.baseFare.toFixed(2);
  if (fields.perMinuteRate !== undefined) patch.perMinuteRate = fields.perMinuteRate.toFixed(4);
  if (fields.perMileRate !== undefined) patch.perMileRate = fields.perMileRate.toFixed(4);
  if (fields.surgeAdjustment !== undefined) patch.surgeAdjustment = fields.surgeAdjustment.toFixed(2);
  if (fields.xlMultiplier !== undefined) patch.xlMultiplier = fields.xlMultiplier.toFixed(2);
  if (fields.suvMultiplier !== undefined) patch.suvMultiplier = fields.suvMultiplier.toFixed(2);
  return patch;
}

export function validateAdminRateCardFields(fields: ReturnType<typeof parseAdminRateCardBody>): string | null {
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    const err = adminRateCardFieldError(k, v);
    if (err) return err;
  }
  return null;
}

/** Same road-distance estimate as POST /api/rides/estimate-fare. */
export function estimateFareRoadFigures(
  pickupLocation: { lat: number; lng: number },
  destinationLocation: { lat: number; lng: number },
) {
  const dLat = ((destinationLocation.lat - pickupLocation.lat) * Math.PI) / 180;
  const dLng = ((destinationLocation.lng - pickupLocation.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((pickupLocation.lat * Math.PI) / 180) *
      Math.cos((destinationLocation.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  const straightLineMiles = 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distanceMiles = straightLineMiles * 1.3;
  const durationMinutes = Math.max(5, Math.round((distanceMiles / 25) * 60));
  return { distanceMiles, durationMinutes };
}

/** Body-only checks — run before storage reads so a DB failure cannot mask a 400. */
export function validateEstimateFareRequestBody(body: Record<string, unknown>) {
  const pickupLocation = body.pickupLocation as { lat: number; lng: number } | undefined;
  const destinationLocation = body.destinationLocation as { lat: number; lng: number } | undefined;
  if (!pickupLocation || !destinationLocation) {
    return { status: 400 as const, body: { message: "pickupLocation and destinationLocation are required" } };
  }
  return null;
}

export function validateCalculateFareRequestBody(body: Record<string, unknown>) {
  const { distance, duration } = body;
  if (!distance || !duration) {
    return { status: 400 as const, body: { message: "Distance and duration required" } };
  }
  const vehicleCheck = validateVehicleTypeInput(
    (body.vehicleType ?? body.requestedVehicleType) as string | undefined,
  );
  if (!vehicleCheck.valid) {
    return { status: 400 as const, body: { message: vehicleCheck.error } };
  }
  return null;
}

export function buildEstimateFareResponse(
  body: Record<string, unknown>,
  rates: PlatformRates,
  promoRidesRemaining: number,
) {
  const bodyError = validateEstimateFareRequestBody(body);
  if (bodyError) return bodyError;
  const pickupLocation = body.pickupLocation as { lat: number; lng: number };
  const destinationLocation = body.destinationLocation as { lat: number; lng: number };
  const { distanceMiles, durationMinutes } = estimateFareRoadFigures(pickupLocation, destinationLocation);
  const estimateVehicle = validateVehicleTypeInput(
    (body.vehicleType ?? body.requestedVehicleType) as string | undefined,
  );
  const estimate = estimateFare(distanceMiles, durationMinutes, {
    vehicleType: estimateVehicle.valid ? estimateVehicle.type : "standard",
    rates,
    promoRidesRemaining,
    wantsSharedRide: !!body.wantsSharedRide,
    sharedDiscountPct: 30,
  });
  return {
    status: 200 as const,
    body: {
      ...estimate,
      promoRidesRemaining,
      acceptanceTimeoutSeconds: ACCEPTANCE_TIMEOUT_SECONDS,
      maxAssignmentAttempts: MAX_ASSIGNMENT_ATTEMPTS,
    },
  };
}

export function buildCalculateFareHandlerResponse(
  body: Record<string, unknown>,
  rates: PlatformRates,
  promoRidesRemaining: number,
) {
  const bodyError = validateCalculateFareRequestBody(body);
  if (bodyError) return bodyError;
  const { distance, duration } = body;
  const vehicleCheck = validateVehicleTypeInput(
    (body.vehicleType ?? body.requestedVehicleType) as string | undefined,
  );
  const vehicleType = vehicleCheck.type ?? "standard";
  return {
    status: 200 as const,
    body: buildCalculateFareResponse(
      Number(distance),
      Number(duration),
      vehicleType,
      rates,
      promoRidesRemaining,
    ),
  };
}

export function buildRideReceiptJson(
  ride: Ride,
  driverName: string,
  rates: PlatformRates,
  walletEnabled: boolean,
) {
  return buildRideReceipt(ride as any, driverName, { walletEnabled, rates });
}

export function driverRateCardPutResponse() {
  return { status: 403 as const, body: { message: DRIVER_RATE_CARD_CENTRALLY_SET_MESSAGE } };
}

export { adminPricingPreviewFare, vehiclePickerFareRuleLine } from "@shared/rateCardConsumer";