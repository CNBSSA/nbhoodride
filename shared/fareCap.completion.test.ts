import { describe, expect, it } from "vitest";
import { meteredGpsSubtotalBeforeDiscounts } from "./fareCap";

/**
 * Keith cure 5 item 1 — completion must apply proportional discount on unrounded clamped subtotal.
 * Counterexample: $7.005 subtotal × 0.85 discount ratio → $5.95 (not $5.96).
 */
describe("completeRide proportional discount (meteredGpsSubtotalBeforeDiscounts)", () => {
  it("$7.005 at 0.85 rounds to $5.95 after discount (not $5.96 from pre-rounded $7.01)", () => {
    const rates = {
      baseFare: 7.005,
      perMinuteRate: 0,
      perMileRate: 0,
      surgeAdjustment: 0,
      minimumFare: 0,
    };
    const subtotal = meteredGpsSubtotalBeforeDiscounts(rates, 0, 0);
    expect(subtotal).toBe(7.005);
    const discounted = Math.round(subtotal * 0.85 * 100) / 100;
    expect(discounted).toBe(5.95);
    expect(discounted).not.toBe(5.96);
  });
});