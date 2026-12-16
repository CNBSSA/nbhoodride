import { describe, expect, it } from "vitest";
import { formatUsd, formatUsdRateComponent } from "./platformRates";

describe("formatUsdRateComponent", () => {
  it("keeps four-decimal per-mile/per-minute specimens that two-decimal rounding would misstate", () => {
    expect(formatUsdRateComponent(0.9123)).toBe("$0.9123");
    expect(formatUsd(0.9123)).toBe("$0.91");
  });
});