import { describe, expect, it, vi } from "vitest";
import { mergePlatformRates } from "@shared/platformRates";
import { estimateFare } from "../rideWorkflowService";

const mockGetPlatformRates = vi.fn();
import { loadCommercialQuoteRates } from "./jobs";

describe("commercial jobs quote embedder (loadCommercialQuoteRates from jobs.ts)", () => {
  it("matches bookJob merge-and-quote path to the cent", async () => {
    const fromStorage = mergePlatformRates({
      baseFare: 4.77,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      minimumFare: 7.7,
      surgeAdjustment: 0.5,
    });
    mockGetPlatformRates.mockResolvedValueOnce(fromStorage);
    const rates = await loadCommercialQuoteRates({ getPlatformRates: mockGetPlatformRates });
    const miles = 6.2;
    const minutes = 18;
    const quote = estimateFare(miles, minutes, { rates, vehicleType: "standard" });
    expect(quote.total).toBe(16.52);
  });
});