import { describe, expect, it, vi } from "vitest";
import { mergePlatformRates } from "@shared/platformRates";
import { estimateFare } from "./rideWorkflowService";

const mockGetPlatformRates = vi.fn();
vi.mock("./storage", () => ({
  storage: {
    getPlatformRates: (...args: unknown[]) => mockGetPlatformRates(...args),
  },
}));

import { priceBooking } from "./bookingQuote";

describe("priceBooking embedder uses getPlatformRates + estimateFare path", () => {
  it("prices through the live card returned by storage", async () => {
    const rates = mergePlatformRates({ baseFare: 4.77, perMileRate: 0.91, perMinuteRate: 0.31, minimumFare: 7.7 });
    mockGetPlatformRates.mockResolvedValueOnce(rates);
    const miles = 6.2;
    const minutes = 18;
    const priced = await priceBooking({
      door: "unit-test",
      userId: "user-test",
      points: [
        { lat: 38.9, lng: -76.85, address: "A" },
        { lat: 38.95, lng: -76.9, address: "B" },
      ],
      appFare: null,
      appMiles: miles,
      appMinutes: minutes,
      vehicleType: "standard",
    });
    const expected = estimateFare(miles, minutes, { rates, vehicleType: "standard" }).total;
    expect(Number(priced.fare)).toBe(expected);
    expect(Number(priced.fare)).toBe(15.99);
  });
});