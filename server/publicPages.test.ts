import { describe, expect, it, vi } from "vitest";
import {
  PUBLIC_RATE_CARD_TABLE_TESTID,
  PUBLIC_RATE_CARD_UNAVAILABLE_NOTE,
  VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE,
} from "@shared/publicRateCard";
import { DEFAULT_PLATFORM_RATES } from "@shared/platformRates";
import { formatMultiplier } from "@shared/vehicleTypes";

const { mockGetPlatformRates } = vi.hoisted(() => ({
  mockGetPlatformRates: vi.fn(),
}));
vi.mock("./storage", () => ({
  storage: {
    getPlatformRates: mockGetPlatformRates,
  },
}));

import {
  PUBLIC_RATE_CARD_CACHE_CONTROL,
  renderAboutPage,
  resolveAboutPlatformRates,
} from "./publicPages";

describe("renderAboutPage embedder", () => {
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

  it("falls back to code defaults when called with no rates (explicit render input)", () => {
    const html = renderAboutPage();
    expect(html).toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
  });

  it("renderAboutPage unavailable resolution omits live table and claim", () => {
    const html = renderAboutPage({ availability: "unavailable" });
    expect(html).toContain(PUBLIC_RATE_CARD_UNAVAILABLE_NOTE);
    expect(html).not.toContain("These are the live figures");
    expect(html).not.toContain(PUBLIC_RATE_CARD_TABLE_TESTID);
    expect(html).toContain("What we do");
  });

  it("renderAboutPage unavailable omits every card-derived multiplier and dollar rate", () => {
    const html = renderAboutPage({ availability: "unavailable" });
    expect(html).toContain(VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE);
    const defaultXl = formatMultiplier(DEFAULT_PLATFORM_RATES.xlMultiplier);
    const defaultSuv = formatMultiplier(DEFAULT_PLATFORM_RATES.suvMultiplier);
    expect(html).not.toContain(defaultXl);
    expect(html).not.toContain(defaultSuv);
    expect(html).not.toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
    expect(html).not.toContain(`$${DEFAULT_PLATFORM_RATES.minimumFare.toFixed(2)}`);
  });
});

describe("resolveAboutPlatformRates embedder", () => {
  it("resolveAboutPlatformRates returns the database card when readable", async () => {
    const live = {
      ...DEFAULT_PLATFORM_RATES,
      baseFare: 4.77,
      perMileRate: 0.91,
    };
    mockGetPlatformRates.mockResolvedValueOnce(live);
    const resolved = await resolveAboutPlatformRates();
    expect(resolved.availability).toBe("live");
    if (resolved.availability === "live") {
      expect(resolved.rates.baseFare).toBe(4.77);
      const html = renderAboutPage(resolved);
      expect(html).toContain("$4.77");
      expect(html).not.toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
    }
  });

  it("resolveAboutPlatformRates marks unavailable on read failure — not code defaults as live", async () => {
    mockGetPlatformRates.mockRejectedValueOnce(new Error("db down"));
    const resolved = await resolveAboutPlatformRates();
    expect(resolved).toEqual({ availability: "unavailable" });
    const html = renderAboutPage(resolved);
    expect(html).toContain(PUBLIC_RATE_CARD_UNAVAILABLE_NOTE);
    expect(html).not.toContain("These are the live figures");
  });

  it("missing-row defaults from storage still count as live when storage resolves", async () => {
    mockGetPlatformRates.mockResolvedValueOnce(DEFAULT_PLATFORM_RATES);
    const resolved = await resolveAboutPlatformRates();
    expect(resolved.availability).toBe("live");
    const html = renderAboutPage(resolved);
    expect(html).toContain("These are the live figures");
    expect(html).toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
  });
});

describe("PUBLIC_RATE_CARD_CACHE_CONTROL constant", () => {
  it("does not allow a max-age stale window", () => {
    expect(PUBLIC_RATE_CARD_CACHE_CONTROL).toBe("no-cache, must-revalidate");
    expect(PUBLIC_RATE_CARD_CACHE_CONTROL).not.toMatch(/max-age=\d+/);
  });
});