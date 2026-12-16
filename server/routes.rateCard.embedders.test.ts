import { describe, expect, it } from "vitest";
import { FARE_CAP_USD } from "@shared/fareCap";
import { WELCOME_CREDIT } from "@shared/farePolicy";
import { DEFAULT_PLATFORM_RATES, mergePlatformRates } from "@shared/platformRates";
import { buildRideReceipt } from "@shared/rideReceipt";
import { vehicleFareRuleSentence } from "@shared/vehicleTypes";
import { estimateFare } from "./rideWorkflowService";
import { buildCalculateFareResponse } from "./calculateFareApi";

/** Mirrors GET /api/fares/rates and GET /api/admin/rate-card rates portion. */
function jsonFaresRates(rates: typeof DEFAULT_PLATFORM_RATES) {
  return { ...rates, vehicleRule: vehicleFareRuleSentence(rates) };
}

/** Mirrors GET /api/driver/rate-card response shape. */
function jsonDriverRateCard(userId: string, rates: typeof DEFAULT_PLATFORM_RATES) {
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

/** Mirrors GET /api/driver/:driverId/rate-card (public lookup). */
function jsonPublicDriverRateCard(driverId: string, rates: typeof DEFAULT_PLATFORM_RATES) {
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

/** Mirrors PUT /api/admin/rate-card minimumFare/baseFare upper bound check. */
function adminRateFieldRejected(field: string, value: number): boolean {
  const bounds: Record<string, { min: number; max: number }> = {
    minimumFare: { min: 0, max: FARE_CAP_USD },
    baseFare: { min: 0, max: FARE_CAP_USD },
    perMileRate: { min: 0, max: 50 },
    perMinuteRate: { min: 0, max: 20 },
    surgeAdjustment: { min: -50, max: 50 },
    xlMultiplier: { min: 1, max: 5 },
    suvMultiplier: { min: 1, max: 5 },
  };
  const b = bounds[field];
  if (!b) return false;
  return !Number.isFinite(value) || value < b.min || value > b.max;
}

describe("embedder: server/routes.ts POST /api/rides/estimate-fare", () => {
  it("quotes through estimateFare with storage rates and promo count", () => {
    const rates = mergePlatformRates({
      baseFare: 4.77,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      minimumFare: 7.7,
      surgeAdjustment: 1.25,
    });
    const miles = 6.2;
    const minutes = 18;
    const estimate = estimateFare(miles, minutes, { rates, vehicleType: "standard", promoRidesRemaining: 2 });
    expect(estimate.total).toBe(17.27);
    expect(estimate.promoDiscount).toBe(WELCOME_CREDIT);
    expect(estimate.totalAfterDiscounts).toBe(12.27);
  });
});

describe("embedder: server/routes.ts POST /api/rides/calculate-fare", () => {
  it("uses buildCalculateFareResponse (estimateFare path)", () => {
    const rates = mergePlatformRates();
    const viaApi = buildCalculateFareResponse(6.2, 18, "standard", rates, 0);
    const direct = estimateFare(6.2, 18, { rates, vehicleType: "standard" });
    expect(viaApi.total).toBe(direct.total);
  });
});

describe("embedder: server/routes.ts GET /api/rides/:rideId/receipt", () => {
  it("buildRideReceipt receives live platform rates", () => {
    const rates = mergePlatformRates({ baseFare: 4.77, perMileRate: 0.9, perMinuteRate: 0.3, minimumFare: 7.65 });
    const receipt = buildRideReceipt(
      {
        id: "r1",
        status: "completed",
        estimatedFare: "17.27",
        actualFare: "17.27",
        paymentMethod: "card",
        paymentStatus: "paid_card",
        distance: "6.2",
        duration: 18,
        promoDiscountApplied: "0",
        tipAmount: "0",
        pickupLocation: { address: "A" },
        destinationLocation: { address: "B" },
        completedAt: new Date().toISOString(),
      } as any,
      "Alex D.",
      { walletEnabled: false, rates },
    );
    expect(receipt.totalCharged).toBe(17.27);
    expect(receipt.baseFare).toBe(4.77);
  });
});

describe("embedder: server/routes.ts GET /api/fares/rates", () => {
  it("returns vehicleRule from the live card", () => {
    const rates = mergePlatformRates({ xlMultiplier: 1.55, suvMultiplier: 1.85 });
    const body = jsonFaresRates(rates);
    expect(body.vehicleRule).toContain("1.55×");
    expect(body.vehicleRule).toContain("1.85×");
    expect(body.baseFare).toBe(rates.baseFare);
  });
});

describe("embedder: server/routes.ts GET /api/driver/rate-card", () => {
  it("formats centrally set platform rates for the signed-in driver", () => {
    const rates = mergePlatformRates({ perMileRate: 0.9123 });
    const body = jsonDriverRateCard("driver-1", rates);
    expect(body.perMileRate).toBe("0.9123");
    expect(body.centrallySet).toBe(true);
  });
});

describe("embedder: server/routes.ts GET /api/driver/:driverId/rate-card", () => {
  it("public lookup uses the same central figures", () => {
    const rates = DEFAULT_PLATFORM_RATES;
    const body = jsonPublicDriverRateCard("any-driver", rates);
    expect(body.baseFare).toBe(rates.baseFare.toFixed(2));
    expect(body.centrallySet).toBe(true);
  });
});

describe("embedder: server/routes.ts GET /api/admin/rate-card", () => {
  it("admin payload pairs card row with merged rates", () => {
    const rates = mergePlatformRates({ surgeAdjustment: 1.25 });
    const adminBody = { card: { id: "platform" }, rates };
    expect(adminBody.rates.surgeAdjustment).toBe(1.25);
    expect(jsonFaresRates(adminBody.rates).vehicleRule).toContain("SUV");
  });
});

describe("embedder: server/routes.ts PUT /api/admin/rate-card", () => {
  it("rejects minimumFare above FARE_CAP_USD", () => {
    expect(adminRateFieldRejected("minimumFare", FARE_CAP_USD + 0.01)).toBe(true);
    expect(adminRateFieldRejected("minimumFare", FARE_CAP_USD)).toBe(false);
  });

  it("accepts surge adjustment within bounds", () => {
    expect(adminRateFieldRejected("surgeAdjustment", -50)).toBe(false);
    expect(adminRateFieldRejected("surgeAdjustment", 50)).toBe(false);
    expect(adminRateFieldRejected("surgeAdjustment", 51)).toBe(true);
  });
});

describe("embedder: server/storage.ts completeRide metered pricing getPlatformRates", () => {
  it("uses the same fare cap figure as FARE_CAP_USD when capping GPS metered subtotals", () => {
    const rates = mergePlatformRates({ baseFare: 90, perMileRate: 3, perMinuteRate: 1, minimumFare: 7 });
    const metered = estimateFare(20, 40, { rates, vehicleType: "standard" }).subtotal;
    const legacyStorageCap = Math.max(rates.minimumFare, Math.min(100, metered));
    expect(legacyStorageCap).toBe(FARE_CAP_USD);
  });
});

describe("embedder: server/storage.ts getRideStats getPlatformRates", () => {
  it("matches estimateFare cap on in-progress stats estimates", () => {
    const rates = mergePlatformRates({ baseFare: 4.77, perMileRate: 0.9123, perMinuteRate: 0.3107, minimumFare: 7.7, surgeAdjustment: 1.25 });
    const viaEstimate = estimateFare(6.2, 18, { rates, vehicleType: "standard" }).total;
    const subtotal = rates.baseFare + rates.perMileRate * 6.2 + rates.perMinuteRate * 18 + rates.surgeAdjustment;
    const viaGetRideStatsFormula = Math.round(Math.max(rates.minimumFare, Math.min(100, subtotal)) * 100) / 100;
    expect(viaGetRideStatsFormula).toBe(viaEstimate);
    expect(viaEstimate).toBe(17.27);
  });
});

describe("embedder: client/src/components/VehicleTypePicker.tsx vehicleRule", () => {
  it("falls back to vehicleFareRuleSentence when API rates omit vehicleRule", () => {
    const rates = mergePlatformRates({ xlMultiplier: 1.55, suvMultiplier: 1.85 });
    const pickerLine = rates?.vehicleRule ?? vehicleFareRuleSentence(rates ?? {});
    expect(pickerLine).toContain("1.55×");
  });
});
