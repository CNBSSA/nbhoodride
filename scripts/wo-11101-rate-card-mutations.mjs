/**
 * WO #11101 named mutation REDs — temporary one-line breaks restored after each run.
 * Prints full vitest counts (files, tests, skipped, exit) for Keith Gate 1 evidence.
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

const VITEST_GLOB =
  "shared/publicRateCard.test.ts shared/fareCap.test.ts shared/farePolicy.test.ts server/publicPages.test.ts server/publicPages.routes.test.ts server/rateCardImpact.embedders.test.ts server/commercial/jobsRateCard.test.ts";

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
  const files = out.match(/Test Files\s+(\d+) failed(?:\s+\|\s+(\d+) passed)?\s+\((\d+)\)/);
  const tests = out.match(/Tests\s+(\d+) failed(?:\s+\|\s+(\d+) passed)?\s+\((\d+)\)/);
  const skipped = out.match(/(\d+) skipped/);
  let failedTitles = [...out.matchAll(/FAIL\s+[^\n]+›\s+(.+)/g)].map((m) => m[1].trim());
  if (failedTitles.length === 0) {
    failedTitles = [...out.matchAll(/^\s+×\s+(.+?)\s+\d+ms$/gm)].map((m) => m[1].trim());
  }
  console.log(`\n=== mutation: ${label} ===`);
  console.log(`command: ${cmd}`);
  console.log(`exit: ${exit}`);
  if (files) {
    console.log(
      `test files: ${files[1] ?? 0} failed, ${files[2] ?? "0"} passed, ${files[3]} total`,
    );
  }
  if (tests) {
    console.log(`tests: ${tests[1] ?? 0} failed, ${tests[2] ?? "0"} passed, ${tests[3]} total`);
  }
  console.log(`skipped: ${skipped ? skipped[1] : "0"}`);
  console.log(`failed test titles (${failedTitles.length}):`);
  for (const t of failedTitles) console.log(`  - ${t}`);
  return { exit, failedTitles };
}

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
];

const originals = new Map(
  mutations.map((m) => [`${root}${m.path}`, readFileSync(`${root}${m.path}`, "utf8")]),
);

let restored = 0;
for (const m of mutations) {
  const full = `${root}${m.path}`;
  const original = originals.get(full);
  const mutated = m.apply(original);
  if (mutated === original) {
    console.error(`mutation ${m.id} made no change — abort`);
    process.exit(2);
  }
  writeFileSync(full, mutated);
  const result = runVitest(m.id);
  writeFileSync(full, original);
  restored += 1;
  if (result.exit === 0) {
    console.error(`mutation ${m.id} did not RED (exit 0)`);
    process.exit(2);
  }
  console.log(`restored: ${m.path}`);
}

console.log(`\nmutations run: ${mutations.length}, files restored: ${restored}`);
console.log("post-restore sanity:");
const clean = runVitest("(e) post-restore clean");
process.exit(clean.exit === 0 ? 0 : 3);