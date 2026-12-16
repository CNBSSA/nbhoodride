import { Session, check, section, FIXTURES } from "./harness.mjs";

function standardQuote(rates, miles, minutes) {
  const subtotal = rates.baseFare + rates.perMileRate * miles + rates.perMinuteRate * minutes + rates.surgeAdjustment;
  return Math.round(Math.max(rates.minimumFare, Math.min(100, subtotal)) * 100) / 100;
}

/**
 * WO #11101 / funnel #756: the signed-out business page must show the same
 * live rate card figures used to quote — never a stale static copy.
 */
export async function run({ base, db }) {
  const html = { headers: { Accept: "text/html", "Cache-Control": "no-cache" } };
  const specimenBase = 4.77;
  const specimenMile = 0.91;
  const specimenMinute = 0.31;

  section("Save prior rate card and set a specimen card");
  const { rows: [before] } = await db.query(
    `SELECT minimum_fare, base_fare, per_minute_rate, per_mile_rate, surge_adjustment, xl_multiplier, suv_multiplier
     FROM platform_rate_card WHERE id='platform'`,
  );
  await db.query(
    `UPDATE platform_rate_card SET base_fare=$1, per_mile_rate=$2, per_minute_rate=$3, minimum_fare=$4 WHERE id='platform'`,
    [specimenBase.toFixed(2), specimenMile.toFixed(4), specimenMinute.toFixed(4), "7.70"],
  );

  try {
    section("Public embedders serve the live figures");
    for (const path of ["/", "/about", "/business"]) {
      const res = await fetch(base + path, html);
      const body = await res.text();
      check(`${path} includes rate card table`, body.includes('data-testid="public-rate-card-table"'));
      check(`${path} shows specimen base fare`, body.includes("$4.77"), path);
      check(`${path} shows specimen per-mile`, body.includes("$0.91"), path);
      check(`${path} is not the SPA shell`, !body.includes('id="root"'), path);
    }

    section("Quote API agrees with the same card");
    const rider = new Session(base);
    check("rider logs in", (await rider.login(FIXTURES.rider.email)).status === 200);
    const miles = 6.2;
    const minutes = 18;
    const api = await rider.req("POST", "/api/rides/calculate-fare", { distance: miles, duration: minutes });
    const rates = {
      minimumFare: 7.7,
      baseFare: specimenBase,
      perMinuteRate: specimenMinute,
      perMileRate: specimenMile,
      surgeAdjustment: 0,
      xlMultiplier: parseFloat(before?.xl_multiplier ?? "1.5"),
      suvMultiplier: parseFloat(before?.suv_multiplier ?? "1.8"),
    };
    const expected = standardQuote(rates, miles, minutes);
    check(
      "calculate-fare matches the published rate card formula",
      api.status === 200 && Math.abs(api.json.total - expected) < 0.011,
      `api=${api.json?.total} expected=${expected}`,
    );
  } finally {
    if (before) {
      await db.query(
        `UPDATE platform_rate_card SET minimum_fare=$1, base_fare=$2, per_minute_rate=$3, per_mile_rate=$4, surge_adjustment=$5, xl_multiplier=$6, suv_multiplier=$7 WHERE id='platform'`,
        [
          before.minimum_fare,
          before.base_fare,
          before.per_minute_rate,
          before.per_mile_rate,
          before.surge_adjustment,
          before.xl_multiplier,
          before.suv_multiplier,
        ],
      );
    }
  }
}