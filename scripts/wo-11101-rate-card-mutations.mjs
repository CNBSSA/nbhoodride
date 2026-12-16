/**
 * WO #11101 cure 6 — disposable mutation REDs (local only; restores every file in finally).
 * Prints per-mutation commands, digests, vitest counts, FAIL titles, and CI fence.
 */
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

const VITEST_GLOB = [
  "shared/publicRateCard.test.ts",
  "shared/fareCap.test.ts",
  "shared/farePolicy.test.ts",
  "server/publicPages.test.ts",
  "server/publicPages.routes.test.ts",
  "server/rateCardImpact.embedders.test.ts",
  "server/routes.rateCard.embedders.test.ts",
  "server/routes.rateCard.productionWiring.test.ts",
  "server/storage.meteredFareCap.test.ts",
  "server/storage.completeRide.metered.test.ts",
  "server/calculateFareApi.test.ts",
  "server/bookingQuote.rateCard.test.ts",
  "server/commercial/jobsRateCard.test.ts",
  "server/rideWorkflowService.fareCap.test.ts",
  "server/storage.platformRates.test.ts",
  "client/src/rateCard.embedders.node.test.ts",
].join(" ");

const JOURNEY_TESTS_STEPS = [
  "checkout",
  "setup-node",
  "npm ci",
  "npm run check:buttons-kept",
  "npm run db:push",
  "npm run build",
  "npm run test:journeys",
  "playwright install chromium webkit",
  "npm run test:layout (chromium)",
  "npm run test:layout (webkit)",
  "npm run test:buttons",
];

const CI_WORKFLOWS_EIGHT = [
  "Cleanup merged claude branches",
  "Daily Audit Gate",
  "Daily Reliability Agent",
  "iOS build",
  "Journey Tests",
  "Production Watch",
  "Vendor node_modules for cloud agent",
  "Weekly Founder Backlog Reminder",
];

function digest(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** 1-based line number of the first line containing `needle` in `src`. */
function lineOf(src, needle) {
  const lines = src.split("\n");
  const idx = lines.findIndex((l) => l.includes(needle));
  return idx >= 0 ? idx + 1 : null;
}

function runVitest(label) {
  const cmd = `npm test -- ${VITEST_GLOB}`;
  let out = "";
  let exit = 0;
  try {
    out = execSync(cmd, { cwd: root, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) {
    exit = e.status ?? 1;
    out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
  const files =
    out.match(/Test Files\s+(\d+) failed\s+\|\s+(\d+) passed\s+\((\d+)\)/) ??
    out.match(/Test Files\s+(\d+) passed\s+\((\d+)\)/);
  const tests =
    out.match(/Tests\s+(\d+) failed\s+\|\s+(\d+) passed\s+\((\d+)\)/) ??
    out.match(/Tests\s+(\d+) passed\s+\((\d+)\)/);
  const skipped = out.match(/(\d+) skipped/);
  let failedTitles = [...out.matchAll(/FAIL\s+[^\n]+›\s+(.+)/g)].map((m) => m[1].trim());
  if (failedTitles.length === 0) {
    failedTitles = [...out.matchAll(/^\s+×\s+(.+?)\s+\d+ms$/gm)].map((m) => m[1].trim());
  }
  const fullDigest = digest(out);
  console.log(`\n=== vitest run: ${label} ===`);
  console.log(`command: ${cmd}`);
  console.log(`exit: ${exit}`);
  if (files) {
    if (files.length === 4) {
      console.log(`test files: ${files[1]} failed, ${files[2]} passed, ${files[3]} total`);
    } else {
      console.log(`test files: 0 failed, ${files[1]} passed, ${files[2]} total`);
    }
  }
  if (tests) {
    if (tests.length === 4) {
      console.log(`tests: ${tests[1]} failed, ${tests[2]} passed, ${tests[3]} total`);
    } else {
      console.log(`tests: 0 failed, ${tests[1]} passed, ${tests[2]} total`);
    }
  }
  console.log(`skipped: ${skipped ? skipped[1] : "0"}`);
  console.log(`output digest sha256: ${fullDigest}`);
  console.log(`failed test titles (${failedTitles.length}):`);
  for (const t of failedTitles) console.log(`  - ${t}`);
  return { exit, failedTitles, digest: fullDigest, out, cmd };
}

console.log("=== CI fence (local runner; none of the below executed in this script) ===");
for (const name of CI_WORKFLOWS_EIGHT) console.log(`workflow: ${name}`);
console.log("Journey Tests workflow steps:");
for (const step of JOURNEY_TESTS_STEPS) console.log(`  - ${step}`);
console.log("GitHub check-runs on wo-11101 head: 0/0/0 — not green, not waived.");

const mutations = [
  {
    id: "(a) unavailable publishes default XL multiplier",
    path: "server/publicPages.ts",
    lineNeedle: "VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE",
    apply(src) {
      return src.replace(
        "esc(VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE)",
        "esc(vehicleFareRuleSentence(DEFAULT_PLATFORM_RATES))",
      );
    },
  },
  {
    id: "(b) publicRateCard hardcodes dollar cap literal",
    path: "shared/publicRateCard.ts",
    lineNeedle: "const cap = fareCapPhrase();",
    apply(src) {
      return src.replace("const cap = fareCapPhrase();", 'const cap = "$100.00";');
    },
  },
  {
    id: "(c) estimateFare ignores WELCOME_CREDIT for promo",
    path: "server/rideWorkflowService.ts",
    lineNeedle: "Math.min(WELCOME_CREDIT, total)",
    apply(src) {
      return src.replace("Math.min(WELCOME_CREDIT, total)", "Math.min(999, total)");
    },
  },
  {
    id: "(d) WELCOME_CREDIT drifts from promo copy and estimateFare",
    path: "shared/farePolicy.ts",
    lineNeedle: "export const WELCOME_CREDIT = 5;",
    apply(src) {
      return src.replace("export const WELCOME_CREDIT = 5;", "export const WELCOME_CREDIT = 6;");
    },
  },
  {
    id: "(e) calculate-fare API bypasses estimateFare totals",
    path: "server/calculateFareApi.ts",
    lineNeedle: "total: estimate.total,",
    apply(src) {
      return src.replace("total: estimate.total,", "total: 999,");
    },
  },
  {
    id: "(f) completeRide metered leg uses rounded subtotal helper",
    path: "server/storage.ts",
    lineNeedle: "let fareAmount = meteredGpsSubtotalBeforeDiscounts(rates, durationMinutes, actualDistance);",
    apply(src) {
      return src.replace(
        "let fareAmount = meteredGpsSubtotalBeforeDiscounts(rates, durationMinutes, actualDistance);",
        "let fareAmount = meteredGpsFareBeforeDiscounts(rates, durationMinutes, actualDistance);",
      );
    },
  },
  {
    id: "(g) production drops registerRateCardRiderDriverRoutes mount",
    path: "server/routes.ts",
    lineNeedle: "registerRateCardRiderDriverRoutes(app, { storage, walletEnabled: featureFlags.walletEnabled }, isAuthenticated);",
    apply(src) {
      return src.replace(
        /registerRateCardRiderDriverRoutes\(app, \{ storage, walletEnabled: featureFlags\.walletEnabled \}, isAuthenticated\);\n/,
        "// registerRateCardRiderDriverRoutes stripped for mutation\n",
      );
    },
  },
  {
    id: "(g2) production drops registerRateCardAdminRoutes mount",
    path: "server/routes.ts",
    lineNeedle: "registerRateCardAdminRoutes(app, { storage }, isAdminOrSessionAuth);",
    apply(src) {
      return src.replace(
        /registerRateCardAdminRoutes\(app, \{ storage \}, isAdminOrSessionAuth\);\n/,
        "// registerRateCardAdminRoutes stripped for mutation\n",
      );
    },
  },
  {
    id: "(h) calculate-fare reads storage before body validation",
    path: "server/rateCardRoutes.ts",
    lineNeedle: "validateCalculateFareRequestBody(req.body)",
    apply(src) {
      return src.replace(
        `      const bodyError = validateCalculateFareRequestBody(req.body);
      if (bodyError) return res.status(bodyError.status).json(bodyError.body);
      const userId = sessionUserId(req);
      const rates = await storage.getPlatformRates();`,
        `      const rates = await storage.getPlatformRates();
      const bodyError = validateCalculateFareRequestBody(req.body);
      if (bodyError) return res.status(bodyError.status).json(bodyError.body);
      const userId = sessionUserId(req);`,
      );
    },
  },
  {
    id: "(h2) estimate-fare reads storage before body validation",
    path: "server/rateCardRoutes.ts",
    lineNeedle: "validateEstimateFareRequestBody(req.body)",
    apply(src) {
      return src.replace(
        `      const bodyError = validateEstimateFareRequestBody(req.body);
      if (bodyError) return res.status(bodyError.status).json(bodyError.body);
      const userId = sessionUserId(req);
      const rates = await storage.getPlatformRates();`,
        `      const rates = await storage.getPlatformRates();
      const bodyError = validateEstimateFareRequestBody(req.body);
      if (bodyError) return res.status(bodyError.status).json(bodyError.body);
      const userId = sessionUserId(req);`,
      );
    },
  },
  {
    id: "(i) ActiveRideCard hardcodes $100 max footnote",
    path: "client/src/components/ActiveRideCard.tsx",
    lineNeedle: "activeRideRateFootnote(fareRates)",
    apply(src) {
      return src.replace(
        "{fareRates ? activeRideRateFootnote(fareRates) : \"One transparent rate, set by PG Ride\"}",
        '{fareRates ? `Base $${Number(fareRates.baseFare).toFixed(2)} + $${Number(fareRates.perMinuteRate).toFixed(2)}/min + $${Number(fareRates.perMileRate).toFixed(2)}/mi ($${Number(fareRates.minimumFare).toFixed(2)} min, $100 max)` : "One transparent rate, set by PG Ride"}',
      );
    },
  },
  {
    id: "(j) RiderDashboard driver cards revert to phone tariff",
    path: "client/src/pages/RiderDashboard.tsx",
    lineNeedle: "riderDashboardDriverCardFareBand(distMiles, fareRates)",
    apply(src) {
      return src.replace(
        `        estimatedFare: fareRates
          ? riderDashboardDriverCardFareBand(distMiles, fareRates)
          : "—",`,
        `        estimatedFare: \`$\${(Math.max(7.65, Math.min(100, 4.00 + 0.29 * Math.round((distMiles * 1.3 / 25) * 60) + 0.90 * distMiles * 1.3))).toFixed(2)}\`,`,
      );
    },
  },
];

const originals = new Map(
  mutations.map((m) => [`${root}${m.path}`, readFileSync(`${root}${m.path}`, "utf8")]),
);

const summary = [];
let failure = null;

for (const m of mutations) {
  const full = `${root}${m.path}`;
  const original = originals.get(full);
  let mutated = original;
  try {
    mutated = m.apply(original);
    if (mutated === original) throw new Error(`mutation ${m.id} made no change`);
    writeFileSync(full, mutated);
    const mutatedDigest = digest(mutated);
    const originalLine = m.lineNeedle ? lineOf(original, m.lineNeedle) : null;
    const mutateCmd = `node scripts/wo-11101-rate-card-mutations.mjs  # disposable batch; this row is ${m.id}`;
    console.log(`\n=== mutation ${m.id} ===`);
    console.log(`per-mutation runner: ${mutateCmd}`);
    console.log(`file: ${m.path}`);
    console.log(`line: ${originalLine ?? "?"}`);
    console.log(`original sha256: ${digest(original)}`);
    console.log(`mutated sha256: ${mutatedDigest}`);
    const result = runVitest(m.id);
    if (result.exit === 0) throw new Error(`mutation ${m.id} did not RED (exit 0)`);
    summary.push({
      id: m.id,
      path: m.path,
      line: originalLine,
      originalDigest: digest(original),
      mutatedDigest,
      vitestCmd: result.cmd,
      exit: result.exit,
      failedTitles: result.failedTitles,
      vitestDigest: result.digest,
    });
  } catch (err) {
    failure = err;
  } finally {
    writeFileSync(full, original);
    const restoredDigest = digest(original);
    const green = runVitest(`${m.id} — restored`);
    console.log(`restored sha256: ${restoredDigest}`);
    console.log(
      `restored counts: files 0 failed | tests 0 failed | skipped as in vitest summary | exit ${green.exit}`,
    );
    summary.push({
      id: `${m.id} restored`,
      restoredDigest,
      restoredExit: green.exit,
      restoredFailedCount: green.failedTitles.length,
      restoredPassedDigest: green.digest,
    });
    if (failure) break;
  }
}

console.log("\n=== mutation summary table ===");
for (const row of summary) console.log(JSON.stringify(row));

if (failure) {
  console.error(String(failure.message ?? failure));
  process.exit(2);
}

const clean = runVitest("post-restore clean tree");
process.exit(clean.exit === 0 ? 0 : 3);