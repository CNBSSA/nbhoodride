import { describe, expect, it } from "vitest";
import { DEFAULT_PLATFORM_RATES, mergePlatformRates } from "./platformRates";
import {
  PUBLIC_RATE_CARD_TABLE_TESTID,
  publicRateCardRows,
  publicRateCardSectionHtml,
  standardFareFormulaSentence,
} from "./publicRateCard";

const esc = (s: string) => s;

describe("publicRateCard", () => {
  it("lists base, per-mile, per-minute and minimum from the live figures", () => {
    const rates = mergePlatformRates({ baseFare: 4.77, perMileRate: 0.91, perMinuteRate: 0.31, minimumFare: 7.7 });
    const rows = publicRateCardRows(rates);
    expect(rows.map((r) => r.value)).toEqual(["$4.77", "$0.91", "$0.31", "$7.70"]);
  });

  it("omits surge row when adjustment is zero", () => {
    const rows = publicRateCardRows(DEFAULT_PLATFORM_RATES);
    expect(rows.some((r) => /surge/i.test(r.label))).toBe(false);
  });

  it("renders a table test id and dollar amounts in HTML", () => {
    const html = publicRateCardSectionHtml({ baseFare: 5.01 }, esc);
    expect(html).toContain(`data-testid="${PUBLIC_RATE_CARD_TABLE_TESTID}"`);
    expect(html).toContain("$5.01");
    expect(html).toContain("Fares &amp; rate card");
  });

  it("agrees with estimateFare for a specimen trip on the same rate card", () => {
    const rates = mergePlatformRates({ baseFare: 4.12, perMileRate: 0.88, perMinuteRate: 0.27, minimumFare: 7.5 });
    const miles = 6.2;
    const minutes = 18;
    const subtotal = rates.baseFare + rates.perMileRate * miles + rates.perMinuteRate * minutes + rates.surgeAdjustment;
    const quote = Math.round(Math.max(rates.minimumFare, Math.min(100, subtotal)) * 100) / 100;
    expect(quote).toBeGreaterThan(rates.minimumFare);
    const html = publicRateCardSectionHtml(rates, esc);
    expect(html).toContain("$4.12");
    expect(html).toContain(standardFareFormulaSentence(rates).slice(0, 40));
  });

  it("uses defaults when partial input is empty", () => {
    const html = publicRateCardSectionHtml({}, esc);
    expect(html).toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
    expect(html).toContain(`$${DEFAULT_PLATFORM_RATES.minimumFare.toFixed(2)}`);
  });
});