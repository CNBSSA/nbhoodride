import { describe, expect, it, vi } from "vitest";

const { mockLimit } = vi.hoisted(() => ({
  mockLimit: vi.fn(),
}));

vi.mock("./db", () => ({
  db: {
    select: () => ({
      from: () => ({
        limit: () => mockLimit(),
      }),
    }),
  },
}));

describe("embedder: server/storage.ts getPlatformRates", () => {
  it("parses platform_rate_card decimals into PlatformRates figures", async () => {
    mockLimit.mockResolvedValueOnce([
      {
        minimumFare: "7.70",
        baseFare: "4.77",
        perMileRate: "0.9123",
        perMinuteRate: "0.3107",
        surgeAdjustment: "1.25",
        xlMultiplier: "1.55",
        suvMultiplier: "1.85",
      },
    ]);
    const { DatabaseStorage } = await import("./storage");
    const storage = new DatabaseStorage();
    const rates = await storage.getPlatformRates();
    expect(rates.baseFare).toBe(4.77);
    expect(rates.perMileRate).toBe(0.9123);
    expect(rates.xlMultiplier).toBe(1.55);
  });

  it("returns DEFAULT_PLATFORM_RATES when no card row exists", async () => {
    mockLimit.mockResolvedValueOnce([]);
    const { DatabaseStorage } = await import("./storage");
    const { DEFAULT_PLATFORM_RATES } = await import("@shared/platformRates");
    const storage = new DatabaseStorage();
    const rates = await storage.getPlatformRates();
    expect(rates.baseFare).toBe(DEFAULT_PLATFORM_RATES.baseFare);
  });
});