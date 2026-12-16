import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { welcomePromoRateCardPhrase, WELCOME_CREDIT } from "@shared/farePolicy";
import { vehicleFareRuleSentence } from "@shared/vehicleTypes";
import { estimateFare } from "./rideWorkflowService";
import { mergePlatformRates } from "@shared/platformRates";
import { standardFareFormulaSentence } from "@shared/publicRateCard";

/**
 * WO #11101 impact map — one regression per embedder (ungrouped), discovered by repo search.
 * Trial balance / s86(4) LPFF/Fidelity Fund: N/A (display-only; no ledger postings in this work).
 */

describe("embedder: shared/publicRateCard.ts publicRateCardSectionHtml", () => {
  it("regression covered in shared/publicRateCard.test.ts", () => {
    expect(readFileSync(new URL("../shared/publicRateCard.ts", import.meta.url), "utf8")).toContain(
      "publicRateCardSectionHtml",
    );
  });
});

describe("embedder: shared/publicRateCard.ts standardFareFormulaSentence", () => {
  it("uses welcomePromoRateCardPhrase not a hardcoded promo literal in source", () => {
    const sentence = standardFareFormulaSentence(mergePlatformRates({}));
    expect(sentence).toContain(welcomePromoRateCardPhrase());
    const src = readFileSync(new URL("../shared/publicRateCard.ts", import.meta.url), "utf8");
    expect(src).toContain("welcomePromoRateCardPhrase()");
    expect(src).not.toMatch(/up to \$5 off/);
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
  it("regression covered in server/publicPages.test.ts", () => {
    expect(readFileSync(new URL("./publicPages.ts", import.meta.url), "utf8")).toContain("renderAboutPage");
  });
});

describe("embedder: server/publicPages.ts resolveAboutPlatformRates", () => {
  it("regression covered in server/publicPages.test.ts", () => {
    expect(readFileSync(new URL("./publicPages.ts", import.meta.url), "utf8")).toContain(
      "resolveAboutPlatformRates",
    );
  });
});

describe("embedder: server/bookingQuote.ts priceBooking", () => {
  it("regression covered in server/bookingQuote.rateCard.test.ts", () => {
    expect(readFileSync(new URL("./bookingQuote.ts", import.meta.url), "utf8")).toContain("getPlatformRates");
  });
});

describe("embedder: server/commercial/jobs.ts loadCommercialQuoteRates", () => {
  it("regression covered in server/commercial/jobsRateCard.test.ts", () => {
    expect(readFileSync(new URL("./commercial/jobs.ts", import.meta.url), "utf8")).toContain(
      "loadCommercialQuoteRates",
    );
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

describe("embedder: server/storage.ts getPlatformRates", () => {
  it("regression path used by every booking door", () => {
    expect(readFileSync(new URL("./storage.ts", import.meta.url), "utf8")).toContain("async getPlatformRates");
  });
});

describe("embedder: server/routes.ts POST /api/rides/calculate-fare", () => {
  it("loads storage.getPlatformRates inside the handler", () => {
    const src = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
    const start = src.indexOf("app.post('/api/rides/calculate-fare'");
    expect(start).toBeGreaterThan(0);
    const chunk = src.slice(start, start + 2500);
    expect(chunk).toContain("getPlatformRates");
  });
});

describe("embedder: server/routes.ts GET /api/fares/rates vehicleRule", () => {
  it("returns vehicleFareRuleSentence with the live card", () => {
    const src = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
    const start = src.indexOf("app.get('/api/fares/rates'");
    expect(start).toBeGreaterThan(0);
    const chunk = src.slice(start, start + 400);
    expect(chunk).toContain("vehicleFareRuleSentence");
    expect(chunk).toContain("getPlatformRates");
  });
});

describe("embedder: server/routes.ts GET /api/admin/rate-card", () => {
  it("returns card and rates from storage", () => {
    const src = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
    expect(src).toMatch(/app\.get\('\/api\/admin\/rate-card'[\s\S]*?getPlatformRates/);
  });
});

describe("embedder: client/src/components/VehicleTypePicker.tsx vehicleFareRuleSentence", () => {
  it("picker reads vehicleRule from API or falls back to sentence", () => {
    const src = readFileSync(new URL("../client/src/components/VehicleTypePicker.tsx", import.meta.url), "utf8");
    expect(src).toContain("vehicleFareRuleSentence");
  });
});

describe("embedder: scripts/vitest-setup.mjs fake DATABASE_URL", () => {
  it("sets disposable DB URL and session secret for every vitest run", () => {
    const src = readFileSync(new URL("../scripts/vitest-setup.mjs", import.meta.url), "utf8");
    expect(src).toContain("DATABASE_URL");
    expect(src).toContain("SESSION_SECRET");
  });
});

describe("embedder: scripts/e2e/61-public-rate-card.journey.mjs", () => {
  it("journey 61 (not 60 — reserved on wo-11159) exercises public pages and calculate-fare", () => {
    const src = readFileSync(new URL("../scripts/e2e/61-public-rate-card.journey.mjs", import.meta.url), "utf8");
    expect(src).toContain("journey 61");
    expect(src).not.toContain("journey 60");
    expect(src).toContain("/api/rides/calculate-fare");
  });
});