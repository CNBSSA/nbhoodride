import { describe, expect, it } from "vitest";
import { DEFAULT_VEHICLE_FARE_MULTIPLIERS } from "@shared/vehicleTypes";
import { mergePlatformRates } from "@shared/platformRates";
import { estimateFare } from "../rideWorkflowService";

/**
 * Regression for server/commercial/jobs.ts lines that merge getPlatformRates
 * with default multipliers and call estimateFare before booking.
 */
describe("commercial jobs quote embedder (getPlatformRates + estimateFare)", () => {
  it("matches the merge-and-quote pattern used in bookJob", () => {
    const fromStorage = mergePlatformRates({
      baseFare: 4.77,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      minimumFare: 7.7,
      surgeAdjustment: 0.5,
    });
    const rates = {
      xlMultiplier: DEFAULT_VEHICLE_FARE_MULTIPLIERS.xl,
      suvMultiplier: DEFAULT_VEHICLE_FARE_MULTIPLIERS.suv,
      ...fromStorage,
    };
    const miles = 6.2;
    const minutes = 18;
    const quote = estimateFare(miles, minutes, { rates, vehicleType: "standard" });
    expect(quote.total).toBe(16.52);
  });
});