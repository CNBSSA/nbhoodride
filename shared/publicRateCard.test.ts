import { describe, expect, it } from "vitest";
import { estimateFare } from "../server/rideWorkflowService";
import { FARE_CAP_USD } from "./fareCap";
import { DEFAULT_PLATFORM_RATES, mergePlatformRates } from "./platformRates";
import {
  PUBLIC_RATE_CARD_TABLE_TESTID,
  PUBLIC_RATE_CARD_UNAVAILABLE_NOTE,
  publicRateCardRows,
  publicRateCardSectionHtml,
  publicRateCardUnavailableSectionHtml,
  standardFareFormulaSentence,
} from "./publicRateCard";

const esc = (s: string) => s;

describe("publicRateCard rows", () => {
  it("lists base, per-mile, per-minute and minimum with stored rate precision", () => {
    const rates = mergePlatformRates({
      baseFare: 4.77,
      perMileRate: 0.9123,
      perMinuteRate: 0.3107,
      minimumFare: 7.7,
    });
    const rows = publicRateCardRows(rates);
    expect(rows.map((r) => r.value)).toEqual(["$4.77", "$0.9123", "$0.3107", "$7.70"]);
  });

  it("omits surge row when adjustment is zero", () => {
    const rows = publicRateCardRows(DEFAULT_PLATFORM_RATES);
    expect(rows.some((r) => /surge/i.test(r.label))).toBe(false);
  });

  it("shows surge adjustment when non-zero", () => {
    const rows = publicRateCardRows(mergePlatformRates({ surgeAdjustment: 2.5 }));
    expect(rows.find((r) => /surge/i.test(r.label))?.value).toBe("$2.50");
  });
});

describe("publicRateCard HTML", () => {
  it("renders a table test id and dollar amounts in HTML", () => {
    const html = publicRateCardSectionHtml({ baseFare: 5.01 }, esc);
    expect(html).toContain(`data-testid="${PUBLIC_RATE_CARD_TABLE_TESTID}"`);
    expect(html).toContain("$5.01");
    expect(html).toContain("Fares &amp; rate card");
    expect(html).toContain("These are the live figures");
  });

  it("unavailable section has no live claim and no fare table", () => {
    const html = publicRateCardUnavailableSectionHtml(esc);
    expect(html).toContain(PUBLIC_RATE_CARD_UNAVAILABLE_NOTE);
    expect(html).not.toContain("These are the live figures");
    expect(html).not.toContain(PUBLIC_RATE_CARD_TABLE_TESTID);
  });

  it("uses defaults when partial input is empty (explicit merge, not DB)", () => {
    const html = publicRateCardSectionHtml({}, esc);
    expect(html).toContain(`$${DEFAULT_PLATFORM_RATES.baseFare.toFixed(2)}`);
    expect(html).toContain(`$${DEFAULT_PLATFORM_RATES.minimumFare.toFixed(2)}`);
  });

  it("standardFareFormulaSentence states both cap applications truthfully", () => {
    const sentence = standardFareFormulaSentence(DEFAULT_PLATFORM_RATES);
    expect(sentence).toContain("before vehicle class");
    expect(sentence).toContain("capped at");
    expect(sentence).toContain("again");
    expect(sentence).toContain(String(FARE_CAP_USD));
  });
});

describe("publicRateCard agrees with estimateFare", () => {
  const specimenChangedCard = mergePlatformRates({
    baseFare: 4.12,
    perMileRate: 0.8811,
    perMinuteRate: 0.2704,
    minimumFare: 7.5,
    surgeAdjustment: 1.25,
    xlMultiplier: 1.5,
    suvMultiplier: 1.8,
  });

  it("exact standard specimen total to the cent", () => {
    const miles = 6.2;
    const minutes = 18;
    const quote = estimateFare(miles, minutes, { rates: specimenChangedCard, vehicleType: "standard" });
    expect(quote.total).toBe(15.7);
    const html = publicRateCardSectionHtml(specimenChangedCard, esc);
    expect(html).toContain("$0.8811");
    expect(html).toContain("$1.25");
    expect(quote.total * 100).toBe(Math.round(quote.total * 100));
  });

  it("minimum fare specimen", () => {
    const rates = mergePlatformRates({ minimumFare: 9.5, baseFare: 3, perMileRate: 0.1, perMinuteRate: 0.1 });
    const quote = estimateFare(0.5, 2, { rates, vehicleType: "standard" });
    expect(quote.total).toBe(9.5);
  });

  it("standard subtotal cap specimen at FARE_CAP_USD", () => {
    const rates = mergePlatformRates({
      baseFare: 80,
      perMileRate: 5,
      perMinuteRate: 1,
      minimumFare: 7,
      surgeAdjustment: 0,
    });
    const quote = estimateFare(10, 30, { rates, vehicleType: "standard" });
    expect(quote.total).toBe(FARE_CAP_USD);
  });

  it("vehicle multiplier with second cap specimen (XL)", () => {
    const rates = mergePlatformRates({
      baseFare: 50,
      perMileRate: 2,
      perMinuteRate: 0.5,
      minimumFare: 7,
      xlMultiplier: 1.5,
    });
    const quote = estimateFare(8, 20, { rates, vehicleType: "xl" });
    expect(quote.total).toBe(FARE_CAP_USD);
    expect(quote.vehicleMultiplier).toBe(1.5);
  });

  it("below-cap XL fare unchanged to the cent", () => {
    const rates = mergePlatformRates({
      baseFare: 4,
      perMileRate: 0.9,
      perMinuteRate: 0.29,
      minimumFare: 7.65,
      xlMultiplier: 1.5,
    });
    const miles = 3;
    const minutes = 10;
    const standard = estimateFare(miles, minutes, { rates, vehicleType: "standard" });
    const xl = estimateFare(miles, minutes, { rates, vehicleType: "xl" });
    expect(standard.total).toBe(9.6);
    expect(xl.total).toBe(14.4);
  });
});