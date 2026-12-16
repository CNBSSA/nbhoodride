/**
 * Server-rendered public copy of the live platform rate card (landing /about).
 * Figures come from the same PlatformRates object used to quote rides.
 */
import { FARE_CAP_USD } from "./fareCap";
import { welcomePromoRateCardPhrase } from "./farePolicy";
import { formatUsd, formatUsdRateComponent, mergePlatformRates, type PlatformRates } from "./platformRates";
import { vehicleFareRuleSentence } from "./vehicleTypes";

export const PUBLIC_RATE_CARD_SECTION_ID = "public-rate-card";
export const PUBLIC_RATE_CARD_TABLE_TESTID = "public-rate-card-table";
export const PUBLIC_RATE_CARD_UNAVAILABLE_NOTE = "Fare figures are unavailable right now. Try again in a moment.";

/** No card-derived multipliers when the live card is unknown (business /about pages). */
export const VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE =
  "XL and SUV fares use a multiplier on the standard fare; wheelchair-accessible rides cost the same as Standard. Live multipliers appear in the rate card when figures are available.";

export type PublicRateCardInput = Partial<PlatformRates>;

export function publicRateCardRows(rates: PlatformRates): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [
    { label: "Base fare (every ride)", value: formatUsd(rates.baseFare) },
    { label: "Per mile", value: formatUsdRateComponent(rates.perMileRate) },
    { label: "Per minute", value: formatUsdRateComponent(rates.perMinuteRate) },
    { label: "Minimum fare", value: formatUsd(rates.minimumFare) },
  ];
  if (rates.surgeAdjustment !== 0) {
    rows.push({ label: "Surge adjustment", value: formatUsd(rates.surgeAdjustment) });
  }
  return rows;
}

function fareCapPhrase(): string {
  return formatUsd(FARE_CAP_USD);
}

/** Plain-text formula matching estimateFare (no promotions or vehicle class on the standard line). */
export function standardFareFormulaSentence(rates: PlatformRates): string {
  const surge =
    rates.surgeAdjustment !== 0
      ? `, plus a ${formatUsd(rates.surgeAdjustment)} adjustment`
      : "";
  const cap = fareCapPhrase();
  return `A standard ride is priced as the base fare plus ${formatUsdRateComponent(rates.perMileRate)} per mile and ${formatUsdRateComponent(rates.perMinuteRate)} per minute${surge}, never below the ${formatUsd(rates.minimumFare)} minimum. The standard subtotal is capped at ${cap} before vehicle class; after XL or SUV multipliers the fare is capped at ${cap} again. ${welcomePromoRateCardPhrase()} apply only after those caps.`;
}

/**
 * HTML fragment for the business page. Labels and amounts are escaped by the caller.
 * `esc` is injected so this module stays free of HTML helpers in tests.
 */
export function publicRateCardSectionHtml(
  input: PublicRateCardInput,
  esc: (s: string) => string,
): string {
  const rates = mergePlatformRates(input);
  const rows = publicRateCardRows(rates);
  const bodyRows = rows
    .map(
      (r) =>
        `<tr><td>${esc(r.label)}</td><td>${esc(r.value)}</td></tr>`,
    )
    .join("\n        ");
  return `<section id="${PUBLIC_RATE_CARD_SECTION_ID}">
      <h2>Fares &amp; rate card</h2>
      <p>${esc(standardFareFormulaSentence(rates))}</p>
      <p>${esc(vehicleFareRuleSentence(rates))}</p>
      <table class="rate-card" data-testid="${PUBLIC_RATE_CARD_TABLE_TESTID}">
        <thead><tr><th>Component</th><th>Rate</th></tr></thead>
        <tbody>
        ${bodyRows}
        </tbody>
      </table>
      <p class="note">These are the live figures used when you see a fare before you confirm a ride. Promotions and coworker-group discounts are applied on top.${
        rates.surgeAdjustment === 0
          ? " There is no surge pricing — the adjustment above is zero on every ride today."
          : ` A ${esc(formatUsd(rates.surgeAdjustment))} surge adjustment is included in the formula when it is in effect.`
      }</p>
    </section>`;
}

/** Shown when the database card cannot be read — never substitute code defaults as "live". */
export function publicRateCardUnavailableSectionHtml(esc: (s: string) => string): string {
  return `<section id="${PUBLIC_RATE_CARD_SECTION_ID}">
      <h2>Fares &amp; rate card</h2>
      <p>${esc(PUBLIC_RATE_CARD_UNAVAILABLE_NOTE)}</p>
    </section>`;
}
