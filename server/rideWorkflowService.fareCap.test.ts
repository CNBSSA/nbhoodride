import { describe, expect, it } from "vitest";
import { FARE_CAP_USD } from "@shared/fareCap";
import { mergePlatformRates } from "@shared/platformRates";
import { estimateFare } from "./rideWorkflowService";

describe("estimateFare fare cap (embedder: rideWorkflowService)", () => {
  const highRates = mergePlatformRates({
    baseFare: 90,
    perMileRate: 3,
    perMinuteRate: 1,
    minimumFare: 7,
  });

  it("caps standard subtotal at FARE_CAP_USD", () => {
    expect(estimateFare(20, 40, { rates: highRates, vehicleType: "standard" }).total).toBe(
      FARE_CAP_USD,
    );
  });

  it("caps again after vehicle multiplier", () => {
    const rates = mergePlatformRates({ ...highRates, xlMultiplier: 1.5 });
    expect(estimateFare(5, 10, { rates, vehicleType: "xl" }).total).toBe(FARE_CAP_USD);
  });

  it("leaves a below-cap standard fare unchanged to the cent", () => {
    const rates = mergePlatformRates();
    expect(estimateFare(6.2, 18, { rates, vehicleType: "standard" }).total).toBe(14.8);
  });
});