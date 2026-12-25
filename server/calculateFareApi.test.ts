import { describe, expect, it } from "vitest";
import { FARE_CAP_USD } from "@shared/fareCap";
import { WELCOME_CREDIT } from "@shared/farePolicy";
import { mergePlatformRates } from "@shared/platformRates";
import { estimateFare } from "./rideWorkflowService";
import { buildCalculateFareResponse } from "./calculateFareApi";

describe("buildCalculateFareResponse (POST /api/rides/calculate-fare embedder)", () => {
  const specimen = mergePlatformRates({
    minimumFare: 7.7,
    baseFare: 4.77,
    perMileRate: 0.9123,
    perMinuteRate: 0.3107,
    surgeAdjustment: 1.25,
    xlMultiplier: 1.55,
    suvMultiplier: 1.85,
  });
  const miles = 6.2;
  const minutes = 18;

  it("matches estimateFare totals to the cent for the journey 61 specimen", () => {
    const expected = estimateFare(miles, minutes, { rates: specimen, vehicleType: "standard" });
    const body = buildCalculateFareResponse(miles, minutes, "standard", specimen, 0);
    expect(body.total).toBe(expected.total);
    expect(body.total).toBe(17.27);
    expect(body.standardTotal).toBe(expected.standardTotal);
    expect(body.timeCharge).toBe(expected.timeCharge);
  });

  it("applies FARE_CAP_USD through estimateFare on high subtotals", () => {
    const high = mergePlatformRates({
      baseFare: 90,
      perMileRate: 3,
      perMinuteRate: 1,
      minimumFare: 7,
    });
    const body = buildCalculateFareResponse(20, 40, "standard", high, 0);
    expect(body.total).toBe(FARE_CAP_USD);
  });

  it("applies WELCOME_CREDIT promo ceiling when promo rides remain", () => {
    const body = buildCalculateFareResponse(miles, minutes, "standard", specimen, 3);
    expect(body.promoDiscount).toBe(WELCOME_CREDIT);
    expect(body.totalAfterPromo).toBe(parseFloat((body.total - WELCOME_CREDIT).toFixed(2)));
    expect(body.promoRidesRemaining).toBe(3);
  });

  it("caps promo at fare when total is below WELCOME_CREDIT", () => {
    const cheap = mergePlatformRates({ baseFare: 2, perMileRate: 0, perMinuteRate: 0, minimumFare: 2 });
    const body = buildCalculateFareResponse(0, 0, "standard", cheap, 1);
    expect(body.total).toBe(2);
    expect(body.promoDiscount).toBe(2);
    expect(body.totalAfterPromo).toBe(0);
  });
});