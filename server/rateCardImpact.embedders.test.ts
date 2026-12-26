import { describe, expect, it, vi } from "vitest";
import { welcomePromoRateCardPhrase, WELCOME_CREDIT } from "@shared/farePolicy";
import { DEFAULT_PLATFORM_RATES, mergePlatformRates } from "@shared/platformRates";
import {
  PUBLIC_RATE_CARD_TABLE_TESTID,
  publicRateCardSectionHtml,
  standardFareFormulaSentence,
} from "@shared/publicRateCard";
import { vehicleFareRuleSentence } from "@shared/vehicleTypes";
import { estimateFare } from "./rideWorkflowService";
import { loadCommercialQuoteRates } from "./commercial/jobs";
import { renderAboutPage, resolveAboutPlatformRates, PUBLIC_RATE_CARD_CACHE_CONTROL } from "./publicPages";
import { buildCalculateFareResponse } from "./calculateFareApi";

const mockGetPlatformRatesBooking = vi.hoisted(() => vi.fn());
vi.mock("./storage", () => ({
  storage: { getPlatformRates: (...args: unknown[]) => mockGetPlatformRatesBooking(...args) },
}));
import { priceBooking } from "./bookingQuote";

/**
 * WO #11101 impact map — one executed regression per embedder (ungrouped).
 * Trial balance / s86(4) LPFF/Fidelity Fund: N/A (display-only; no ledger postings).
 */

const esc = (s: string) => s;

describe("embedder: shared/publicRateCard.ts publicRateCardSectionHtml", () => {
  it("renders live table test id and figures", () => {
    const html = publicRateCardSectionHtml({ baseFare: 4.77, perMileRate: 0.9123 }, esc);
    expect(html).toContain(PUBLIC_RATE_CARD_TABLE_TESTID);
    expect(html).toContain("$4.77");
  });
});

describe("embedder: shared/publicRateCard.ts standardFareFormulaSentence", () => {
  it("uses welcomePromoRateCardPhrase in executed sentence", () => {
    const sentence = standardFareFormulaSentence(mergePlatformRates({}));
    expect(sentence).toContain(welcomePromoRateCardPhrase());
  });
});

describe("embedder: shared/publicRateCard.ts vehicleFareRuleSentence in live section", () => {
  it("publishes vehicle multipliers from the card passed in", () => {
    const rates = mergePlatformRates({ xlMultiplier: 1.55, suvMultiplier: 1.85 });
    expect(vehicleFareRuleSentence(rates)).toContain("1.55×");
    expect(vehicleFareRuleSentence(rates)).toContain("1.85×");
  });
});

describe("embedder: server/publicPages.ts renderAboutPage", () => {
  it("embeds dynamic rate card table", () => {
    const html = renderAboutPage({ ...DEFAULT_PLATFORM_RATES, baseFare: 4.44 });
    expect(html).toContain(PUBLIC_RATE_CARD_TABLE_TESTID);
    expect(html).toContain("$4.44");
  });
});

describe("embedder: server/publicPages.ts resolveAboutPlatformRates", () => {
  it("returns unavailable when getPlatformRates throws", async () => {
    mockGetPlatformRatesBooking.mockRejectedValueOnce(new Error("db down"));
    const resolved = await resolveAboutPlatformRates();
    expect(resolved.availability).toBe("unavailable");
  });
});

describe("embedder: server/bookingQuote.ts priceBooking", () => {
  it("prices through getPlatformRates and estimateFare", async () => {
    const rates = mergePlatformRates({ baseFare: 4.77, perMileRate: 0.91, perMinuteRate: 0.31, minimumFare: 7.7 });
    mockGetPlatformRatesBooking.mockResolvedValueOnce(rates);
    const miles = 6.2;
    const minutes = 18;
    const priced = await priceBooking({
      door: "impact-map",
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
  });
});

describe("embedder: server/commercial/jobs.ts loadCommercialQuoteRates", () => {
  it("merges platform rates onto delivery tariff defaults", async () => {
    const rates = await loadCommercialQuoteRates({
      getPlatformRates: async () => mergePlatformRates({ baseFare: 9.99 }),
    });
    expect(rates.baseFare).toBe(9.99);
  });
});

describe("embedder: server/rideWorkflowService.ts estimateFare", () => {
  it("promo discount ceiling matches WELCOME_CREDIT", () => {
    const rates = mergePlatformRates({ baseFare: 20, perMileRate: 0, perMinuteRate: 0, minimumFare: 0 });
    const withPromo = estimateFare(0, 0, { rates, vehicleType: "standard", promoRidesRemaining: 1 });
    expect(withPromo.promoDiscount).toBe(WELCOME_CREDIT);
  });
});

describe("embedder: server/rideWorkflowService.ts estimateFare shared discount", () => {
  it("applies shared ride percent when requested", () => {
    const rates = mergePlatformRates({ baseFare: 10, perMileRate: 0, perMinuteRate: 0, minimumFare: 0 });
    const shared = estimateFare(0, 0, { rates, vehicleType: "standard", wantsSharedRide: true, sharedDiscountPct: 30 });
    expect(shared.sharedDiscount).toBe(3);
    expect(shared.totalAfterDiscounts).toBe(7);
  });
});

describe("embedder: server/calculateFareApi.ts POST /api/rides/calculate-fare", () => {
  it("matches journey 61 specimen quote", () => {
    const specimen = mergePlatformRates({
      minimumFare: 7.7,
      baseFare: 4.77,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      surgeAdjustment: 1.25,
    });
    expect(buildCalculateFareResponse(6.2, 18, "standard", specimen, 0).total).toBe(17.27);
  });
});

describe("embedder: scripts/vitest-setup.mjs", () => {
  it("DATABASE_URL and SESSION_SECRET are set for vitest", () => {
    expect(process.env.DATABASE_URL).toMatch(/^postgresql:\/\//);
    expect(process.env.SESSION_SECRET?.length).toBeGreaterThan(0);
  });
});

describe("embedder: scripts/e2e/65-public-rate-card.journey.mjs", () => {
  it("exports an async run hook for the journey harness", async () => {
    const mod = await import("../scripts/e2e/65-public-rate-card.journey.mjs");
    expect(typeof mod.run).toBe("function");
    expect(mod.run.length).toBe(1);
  });
});

describe("embedder: server/publicPages.ts cache headers", () => {
  it("PUBLIC_RATE_CARD_CACHE_CONTROL is no-cache must-revalidate", () => {
    expect(PUBLIC_RATE_CARD_CACHE_CONTROL).toBe("no-cache, must-revalidate");
  });
});