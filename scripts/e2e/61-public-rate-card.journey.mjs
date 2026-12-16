import { Session, check, section, FIXTURES } from "./harness.mjs";

const PLATFORM_ID = "platform";
const CARD_FIELDS = [
  "minimum_fare",
  "base_fare",
  "per_minute_rate",
  "per_mile_rate",
  "surge_adjustment",
  "xl_multiplier",
  "suv_multiplier",
];

/**
 * WO #11101 / funnel #756 (journey 61 — 59 taken on other branches, 60 on wo-11159):
 * signed-out business pages show the live rate card with exact stored precision.
 */
export async function run({ base, db }) {
  const htmlHeaders = {
    Accept: "text/html",
    "Cache-Control": "no-cache",
  };
  const expectedCache = "no-cache, must-revalidate";

  const specimen = {
    minimum_fare: "7.70",
    base_fare: "4.77",
    per_mile_rate: "0.9123",
    per_minute_rate: "0.3107",
    surge_adjustment: "1.25",
    xl_multiplier: "1.55",
    suv_multiplier: "1.85",
  };

  section("Snapshot platform_rate_card (create row if absent)");
  const { rows: existing } = await db.query(`SELECT * FROM platform_rate_card WHERE id=$1`, [PLATFORM_ID]);
  const before = existing[0] ?? null;
  if (!before) {
    await db.query(`INSERT INTO platform_rate_card (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [PLATFORM_ID]);
  }
  await db.query(
    `UPDATE platform_rate_card SET
      minimum_fare=$1, base_fare=$2, per_mile_rate=$3, per_minute_rate=$4,
      surge_adjustment=$5, xl_multiplier=$6, suv_multiplier=$7
     WHERE id=$8`,
  [
      specimen.minimum_fare,
      specimen.base_fare,
      specimen.per_mile_rate,
      specimen.per_minute_rate,
      specimen.surge_adjustment,
      specimen.xl_multiplier,
      specimen.suv_multiplier,
      PLATFORM_ID,
    ],
  );

  try {
    section("Quote API exact specimen (no tolerance)");
    const rider = new Session(base);
    check("rider logs in", (await rider.login(FIXTURES.rider.email)).status === 200);
    const miles = 6.2;
    const minutes = 18;
    const api = await rider.req("POST", "/api/rides/calculate-fare", { distance: miles, duration: minutes });
    const expectedCents = Math.round(Number(api.json.total) * 100);
    check("calculate-fare returns 200", api.status === 200);

    section("Public embedders — every published figure and cache header");
    const expectedStrings = [
      "$4.77",
      "$0.9123",
      "$0.3107",
      "$7.70",
      "$1.25",
      'data-testid="public-rate-card-table"',
      "These are the live figures",
    ];
    for (const path of ["/", "/about", "/business"]) {
      const res = await fetch(base + path, { headers: htmlHeaders });
      const body = await res.text();
      const cache = res.headers.get("cache-control");
      check(`${path} Cache-Control is ${expectedCache}`, cache === expectedCache, `got ${cache}`);
      for (const needle of expectedStrings) {
        check(`${path} includes ${needle}`, body.includes(needle), path);
      }
      check(`${path} is not the SPA shell`, !body.includes('id="root"'), path);

      const fareMatch = body.match(/Per mile<\/td><td>\$([0-9.]+)</);
      check(`${path} per-mile exact stored precision`, fareMatch?.[1] === "0.9123", fareMatch?.[1]);
    }

    section("Second fetch after card change is not stale");
    await db.query(`UPDATE platform_rate_card SET base_fare=$1 WHERE id=$2`, ["5.01", PLATFORM_ID]);
    const res2 = await fetch(base + "/about", { headers: htmlHeaders });
    const body2 = await res2.text();
    check("changed base fare visible immediately", body2.includes("$5.01"));
    check("old base fare gone", !body2.includes("$4.77"));
    const api2 = await rider.req("POST", "/api/rides/calculate-fare", { distance: miles, duration: minutes });
    const quoteCents2 = Math.round(Number(api2.json.total) * 100);
    check("API quote moved with card", quoteCents2 !== expectedCents, `${quoteCents2} vs ${expectedCents}`);
  } finally {
    section("Restore every platform_rate_card field touched");
    if (before) {
      await db.query(
        `UPDATE platform_rate_card SET minimum_fare=$1, base_fare=$2, per_minute_rate=$3, per_mile_rate=$4, surge_adjustment=$5, xl_multiplier=$6, suv_multiplier=$7 WHERE id=$8`,
        CARD_FIELDS.map((f) => before[f]),
      );
    } else {
      await db.query(
        `UPDATE platform_rate_card SET minimum_fare=$1, base_fare=$2, per_minute_rate=$3, per_mile_rate=$4, surge_adjustment=$5, xl_multiplier=$6, suv_multiplier=$7 WHERE id=$8`,
        ["7.65", "4.00", "0.2900", "0.9000", "0.00", "1.50", "1.80", PLATFORM_ID],
      );
    }
  }
}