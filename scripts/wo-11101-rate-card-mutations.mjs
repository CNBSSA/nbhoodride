/**
 * WO #11101 named mutation REDs — disposable one-line breaks with try/finally restore.
 * Prints full vitest counts, SHA-256 digests, CI workflow fence, and per-mutation restore counts.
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
  "server/storage.meteredFareCap.test.ts",
  "server/calculateFareApi.test.ts",
  "server/bookingQuote.rateCard.test.ts",
  "server/commercial/jobsRateCard.test.ts",
  "server/rideWorkflowService.fareCap.test.ts",
  "server/storage.platformRates.test.ts",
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
  } else {
    console.log("test files: (parse failed — see raw output tail)");
  }
  if (tests) {
    if (tests.length === 4) {
      console.log(`tests: ${tests[1]} failed, ${tests[2]} passed, ${tests[3]} total`);
    } else {
      console.log(`tests: 0 failed, ${tests[1]} passed, ${tests[2]} total`);
    }
  } else {
    console.log("tests: (parse failed — see raw output tail)");
  }
  console.log(`skipped: ${skipped ? skipped[1] : "0"}`);
  console.log(`output digest sha256: ${fullDigest}`);
  console.log(`failed test titles (${failedTitles.length}):`);
  for (const t of failedTitles) console.log(`  - ${t}`);
  if (failedTitles.length === 0 && exit !== 0) {
    console.log("raw tail:\n" + out.split("\n").slice(-40).join("\n"));
  }
  return { exit, failedTitles, digest: fullDigest, out };
}

console.log("=== CI fence (local is NOT CI; none of the below were run in this script) ===");
console.log(`GitHub Actions workflows (API lists ${CI_WORKFLOWS_EIGHT.length}, repo checkout has 7 yaml files):`);
for (const name of CI_WORKFLOWS_EIGHT) console.log(`  - ${name}`);
console.log("Journey Tests workflow steps (from .github/workflows/journey-tests.yml):");
for (const step of JOURNEY_TESTS_STEPS) console.log(`  - ${step}`);
console.log("Status: 0/0/0 check-runs on branch — not green, not waived.");

const mutations = [
  {
    id: "(a) unavailable publishes default XL multiplier",
    path: "server/publicPages.ts",
    apply(src) {
      if (!src.includes("esc(VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE)")) {
        throw new Error("anchor esc(VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE) missing");
      }
      return src.replace(
        "esc(VEHICLE_FARE_RULE_WHEN_RATE_CARD_UNAVAILABLE)",
        "esc(vehicleFareRuleSentence(DEFAULT_PLATFORM_RATES))",
      );
    },
    expectExit: 1,
  },
  {
    id: "(b) publicRateCard hardcodes dollar cap literal",
    path: "shared/publicRateCard.ts",
    apply(src) {
      return src.replace("const cap = fareCapPhrase();", 'const cap = "$100.00";');
    },
    expectExit: 1,
  },
  {
    id: "(c) estimateFare ignores WELCOME_CREDIT for promo",
    path: "server/rideWorkflowService.ts",
    apply(src) {
      return src.replace("Math.min(WELCOME_CREDIT, total)", "Math.min(999, total)");
    },
    expectExit: 1,
  },
  {
    id: "(d) WELCOME_CREDIT drifts from promo copy and estimateFare",
    path: "shared/farePolicy.ts",
    apply(src) {
      return src.replace("export const WELCOME_CREDIT = 5;", "export const WELCOME_CREDIT = 6;");
    },
    expectExit: 1,
  },
  {
    id: "(e) calculate-fare API bypasses estimateFare totals",
    path: "server/calculateFareApi.ts",
    apply(src) {
      return src.replace("total: estimate.total,", "total: 999,");
    },
    expectExit: 1,
  },
];

const originals = new Map(
  mutations.map((m) => [`${root}${m.path}`, readFileSync(`${root}${m.path}`, "utf8")]),
);

let restoredFileCount = 0;
let failure = null;
for (const m of mutations) {
  const full = `${root}${m.path}`;
  const original = originals.get(full);
  let mutated = original;
  try {
    mutated = m.apply(original);
    if (mutated === original) {
      throw new Error(`mutation ${m.id} made no change`);
    }
    writeFileSync(full, mutated);
    const mutatedDigest = digest(mutated);
    console.log(`\n=== mutation ${m.id} ===`);
    console.log(`mutated file: ${m.path}`);
    console.log(`mutated sha256: ${mutatedDigest}`);
    const result = runVitest(m.id);
    if (result.exit === 0) {
      throw new Error(`mutation ${m.id} did not RED (exit 0)`);
    }
    restoredFileCount += 1;
    console.log(`mutation ${m.id} restored green after finally: pending (per-mutation vitest exit ${result.exit})`);
  } catch (err) {
    failure = err;
  } finally {
    writeFileSync(full, original);
    const restoredDigest = digest(original);
    console.log(`restored sha256 (${m.path}): ${restoredDigest}`);
    const green = runVitest(`${m.id} — restored`);
    console.log(
      `per-mutation restored green: test files exit ${green.exit}, digest ${green.digest}`,
    );
    if (failure) break;
  }
}

if (failure) {
  console.error(String(failure.message ?? failure));
  process.exit(2);
}

console.log(`\nmutations run: ${mutations.length}, per-mutation files restored: ${restoredFileCount} (each 1)`);
console.log("post-restore sanity:");
const clean = runVitest("(f) post-restore clean");
console.log(`aggregate restored file writes: ${restoredFileCount} mutation passes + 1 final restore per file in finally`);
process.exit(clean.exit === 0 ? 0 : 3);