import { describe, expect, it, vi, beforeEach } from "vitest";
import { mergePlatformRates } from "@shared/platformRates";
import { readFileSync } from "node:fs";
import { estimateFare } from "./rideWorkflowService";

const mockSet = vi.hoisted(() => vi.fn());
const mockGetRide = vi.hoisted(() => vi.fn());
const mockGetPlatformRates = vi.hoisted(() => vi.fn());

vi.mock("./db", () => ({
  db: {
    update: vi.fn(() => ({
      set: (data: unknown) => {
        mockSet(data);
        return {
          where: () => ({
            returning: () => Promise.resolve([{ id: "ride-metered-pin", ...(data as object) }]),
          }),
        };
      },
    })),
  },
}));

vi.mock("./fleet/earnings", () => ({
  fleetStampForDriver: vi.fn().mockResolvedValue(null),
}));

/**
 * WO #11101 cure 6 item 1 — pin the real completeRide metered leg (storage ~2284).
 * Reverting to meteredGpsFareBeforeDiscounts must RED these tests (mutation script item f).
 * Trial balance / s86(4) LPFF/Fidelity Fund: N/A (no ledger postings).
 */
describe("embedder: server/storage.ts completeRide metered GPS subtotal (line ~2284)", () => {
  beforeEach(() => {
    mockSet.mockClear();
    mockGetRide.mockReset();
    mockGetPlatformRates.mockReset();
  });

  async function runCompleteRide(ride: Record<string, unknown>, rates: ReturnType<typeof mergePlatformRates>) {
    mockGetRide.mockResolvedValue(ride);
    mockGetPlatformRates.mockResolvedValue(rates);
    const { DatabaseStorage } = await import("./storage");
    const storage = new DatabaseStorage();
    vi.spyOn(storage, "getRide").mockImplementation(mockGetRide);
    vi.spyOn(storage, "getPlatformRates").mockImplementation(mockGetPlatformRates);
    vi.spyOn(storage, "calculateActualDistance").mockReturnValue(Number(ride._distanceMiles ?? 0));
    await storage.completeRide("ride-metered-pin", "driver-1", undefined, undefined, "metered");
    expect(mockSet).toHaveBeenCalled();
    return mockSet.mock.calls[0][0] as { actualFare?: string };
  }

  it("production source calls meteredGpsSubtotalBeforeDiscounts at completeRide metered leg", () => {
    const src = readFileSync(new URL("./storage.ts", import.meta.url), "utf8");
    const leg = src.split("if (actualFare === undefined)")[1]?.split("meteredUnscaled")[0] ?? "";
    expect(leg).toContain("meteredGpsSubtotalBeforeDiscounts(");
    expect(leg).not.toContain("meteredGpsFareBeforeDiscounts(");
  });

  it("$7.005 subtotal × 0.85 group ratio → metered actualFare $5.95 (not $5.96 from pre-rounded $7.01)", async () => {
    const now = Date.now();
    const rates = mergePlatformRates({
      baseFare: 7.005,
      perMinuteRate: 0,
      perMileRate: 0,
      minimumFare: 0,
      surgeAdjustment: 0,
    });
    const update = await runCompleteRide(
      {
        driverId: "driver-1",
        status: "in_progress",
        startedAt: new Date(now - 60_000),
        routePath: [
          { lat: 38.98, lng: -76.84, timestamp: now - 30_000 },
          { lat: 38.98, lng: -76.84, timestamp: now },
        ],
        originalFare: "10.00",
        estimatedFare: "8.50",
        promoDiscountApplied: "0",
        paymentMethod: "card",
        _distanceMiles: 0,
      },
      rates,
    );
    expect(update.actualFare).toBe("5.95");
    expect(update.actualFare).not.toBe("5.96");
  });

  it("journey 61 specimen with base $5.01 → metered actualFare $17.51 at 6.2 mi / 18 min", async () => {
    const now = Date.now();
    const rates = mergePlatformRates({
      minimumFare: 7.7,
      baseFare: 5.01,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      surgeAdjustment: 1.25,
    });
    const miles = 6.2;
    const minutes = 18;
    const quoted = estimateFare(miles, minutes, { rates, vehicleType: "standard" });
    expect(quoted.total).toBe(17.51);
    const update = await runCompleteRide(
      {
        driverId: "driver-1",
        status: "in_progress",
        startedAt: new Date(now - minutes * 60_000),
        routePath: [
          { lat: 38.98, lng: -76.84, timestamp: now - (minutes - 1) * 60_000 },
          { lat: 38.97, lng: -76.86, timestamp: now },
        ],
        originalFare: "20.00",
        estimatedFare: "20.00",
        promoDiscountApplied: "0",
        paymentMethod: "card",
        _distanceMiles: miles,
      },
      rates,
    );
    expect(update.actualFare).toBe("17.51");
  });

  it("explicit specimen quote $17.27 at 6.2 mi / 18 min with platform base $4.77", async () => {
    const now = Date.now();
    const rates = mergePlatformRates({
      minimumFare: 7.7,
      baseFare: 4.77,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      surgeAdjustment: 1.25,
    });
    const miles = 6.2;
    const minutes = 18;
    expect(estimateFare(miles, minutes, { rates, vehicleType: "standard" }).total).toBe(17.27);
    const update = await runCompleteRide(
      {
        driverId: "driver-1",
        status: "in_progress",
        startedAt: new Date(now - minutes * 60_000),
        routePath: [
          { lat: 38.98, lng: -76.84, timestamp: now - (minutes - 1) * 60_000 },
          { lat: 38.97, lng: -76.86, timestamp: now },
        ],
        originalFare: "20.00",
        estimatedFare: "20.00",
        promoDiscountApplied: "0",
        paymentMethod: "card",
        _distanceMiles: miles,
      },
      rates,
    );
    expect(update.actualFare).toBe("17.27");
  });
});