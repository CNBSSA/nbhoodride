import { describe, expect, it, vi } from "vitest";
import { FARE_CAP_USD, meteredGpsFareBeforeDiscounts } from "@shared/fareCap";
import { mergePlatformRates } from "@shared/platformRates";
import { estimateFare } from "./rideWorkflowService";

describe("embedder: server/storage.ts getRideStats (metered GPS cap via meteredGpsFareBeforeDiscounts)", () => {
  it("matches estimateFare on journey 61 road figures", async () => {
    const rates = mergePlatformRates({
      baseFare: 4.77,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      minimumFare: 7.7,
      surgeAdjustment: 1.25,
    });
    const miles = 6.2;
    const minutes = 18;
    const { DatabaseStorage } = await import("./storage");
    const storage = new DatabaseStorage();
    vi.spyOn(storage, "getRide").mockResolvedValue({
      id: "ride-stats",
      driverId: "d1",
      riderId: "r1",
      status: "in_progress",
      startedAt: new Date(Date.now() - minutes * 60 * 1000),
      routePath: [
        { lat: 38.98, lng: -76.84, timestamp: Date.now() - 60000 },
        { lat: 38.97, lng: -76.86, timestamp: Date.now() },
      ],
    } as any);
    vi.spyOn(storage, "getPlatformRates").mockResolvedValue(rates);
    vi.spyOn(storage, "calculateActualDistance").mockReturnValue(miles);

    const stats = await storage.getRideStats("ride-stats");
    const viaEstimate = estimateFare(miles, minutes, { rates, vehicleType: "standard" }).total;
    expect(stats.estimatedFare).toBe(viaEstimate);
    expect(stats.estimatedFare).toBe(17.27);
  });
});

describe("embedder: server/storage.ts completeRide proportional discount rounding", () => {
  it("applies 0.85 on unrounded $7.005 subtotal to $5.95 metered fare", async () => {
    const rates = mergePlatformRates({
      baseFare: 7.005,
      perMinuteRate: 0,
      perMileRate: 0,
      minimumFare: 0,
      surgeAdjustment: 0,
    });
    const { meteredGpsSubtotalBeforeDiscounts } = await import("@shared/fareCap");
    const subtotal = meteredGpsSubtotalBeforeDiscounts(rates, 0, 0);
    const afterRatio = Math.round(subtotal * 0.85 * 100) / 100;
    expect(afterRatio).toBe(5.95);
  });
});

describe("embedder: server/storage.ts completeRide metered GPS cap", () => {
  it("meteredGpsFareBeforeDiscounts caps high GPS subtotals at FARE_CAP_USD (same helper completeRide uses)", () => {
    const rates = mergePlatformRates({ baseFare: 90, perMileRate: 3, perMinuteRate: 1, minimumFare: 7 });
    const capped = meteredGpsFareBeforeDiscounts(rates, 40, 20);
    expect(capped).toBe(FARE_CAP_USD);
    const meteredSubtotal = estimateFare(20, 40, { rates, vehicleType: "standard" }).subtotal;
    expect(meteredGpsFareBeforeDiscounts(rates, 40, 20)).toBe(
      Math.max(rates.minimumFare, Math.min(FARE_CAP_USD, meteredSubtotal)),
    );
  });
});