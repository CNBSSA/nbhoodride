import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FARE_CAP_USD } from "./fareCap";
import { standardFareFormulaSentence } from "./publicRateCard";
import { DEFAULT_PLATFORM_RATES, formatUsd } from "./platformRates";

describe("FARE_CAP_USD (single cap source)", () => {
  it("standardFareFormulaSentence references the same cap constant, not a second literal", () => {
    const sentence = standardFareFormulaSentence(DEFAULT_PLATFORM_RATES);
    const capText = formatUsd(FARE_CAP_USD);
    expect(sentence).toContain(capText);
    expect((sentence.match(new RegExp(capText.replace("$", "\\$"), "g")) ?? []).length).toBe(2);
  });

  it("publicRateCard.ts does not hardcode a dollar cap literal in source", () => {
    const src = readFileSync(new URL("./publicRateCard.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/\$100\.00/);
    expect(src).toContain("fareCapPhrase()");
  });
});