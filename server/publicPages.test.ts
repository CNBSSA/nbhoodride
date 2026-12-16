import { describe, expect, it, vi } from "vitest";
import { PUBLIC_RATE_CARD_TABLE_TESTID } from "@shared/publicRateCard";
import { DEFAULT_PLATFORM_RATES } from "@shared/platformRates";

const { mockGetPlatformRates } = vi.hoisted(() => ({
  mockGetPlatformRates: vi.fn(),
}));
vi.mock("./storage", () => ({
  storage: {
    getPlatformRates: mockGetPlatformRates,
  },
}));

import { renderAboutPage, resolveAboutPlatformRates } from "./publicPages";

describe("renderAboutPage", () => {
  it("embeds the dynamic rate card table with figures from the input", () => {
    const html = renderAboutPage({
      baseFare: 4.44,
      perMileRate: 0.95,
      perMinuteRate: 0.33,
      minimumFare: 8.01,
      surgeAdjustment: 0,
      xlMultiplier: 1.5,
      suvMultiplier: 1.8,
    });
    expect(html).toContain(`data-testid="${PUBLIC_RATE_CARD_TABLE_TESTID}"`);
    expect(html).toContain("$4.44");
    expect(html).toContain("$0.95");
    expect(html).toContain("$0.33");
    expect(html).toContain("$8.01");
    expect(html).toContain("Refunds, cancellations");
  });

  it("falls back to code defaults when called with no rates", () => {
    const html = renderAboutPage();
    expect(html).toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
  });

  it("resolveAboutPlatformRates returns the database card, not defaults", async () => {
    const live = {
      ...DEFAULT_PLATFORM_RATES,
      baseFare: 4.77,
      perMileRate: 0.91,
    };
    mockGetPlatformRates.mockResolvedValueOnce(live);
    const rates = await resolveAboutPlatformRates();
    const html = renderAboutPage(rates);
    expect(html).toContain("$4.77");
    expect(html).not.toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
  });

  it("resolveAboutPlatformRates uses code defaults when the database is unreachable", async () => {
    mockGetPlatformRates.mockRejectedValueOnce(new Error("db down"));
    const rates = await resolveAboutPlatformRates();
    expect(rates.baseFare).toBe(DEFAULT_PLATFORM_RATES.baseFare);
  });
});