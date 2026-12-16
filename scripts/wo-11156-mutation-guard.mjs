#!/usr/bin/env node
/**
 * WO #11156 Keith Gate 1 — NOT in CI. Temporarily mutates tracked sources,
 * runs the permanent bite tests expecting failure, then restores from the
 * snapshot taken at start (no git checkout — safe with uncommitted work).
 *
 *   node scripts/wo-11156-mutation-guard.mjs
 *   cwd: repo root · exit 0 only if every case FAILed as expected · restore count = cases
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RENTAL = path.join(ROOT, "shared/rental.ts");
const OWNERS = path.join(ROOT, "server/rental/owners.ts");

const originals = new Map([
  [RENTAL, readFileSync(RENTAL, "utf8")],
  [OWNERS, readFileSync(OWNERS, "utf8")],
]);

function restoreAll() {
  for (const [file, text] of originals) {
    writeFileSync(file, text, "utf8");
  }
}

function runVitest(args) {
  try {
    const out = execSync(`npm test -- --run ${args}`, {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      shell: "/bin/bash",
    });
    return { code: 0, out };
  } catch (err) {
    const out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    return { code: err.status ?? 1, out };
  }
}

/** Canonical vitest failure titles (full path › name), unellipsized, deduped. */
function vitestFailLabels(out) {
  const labels = [];
  for (const line of out.split("\n")) {
    const fail = line.match(/^\s*FAIL\s+(.+)$/);
    if (fail) labels.push(fail[1].trim());
  }
  return [...new Set(labels.filter(Boolean))];
}

function vitestPassedCount(out) {
  const m = out.match(/Tests\s+(\d+)\s+passed\b/);
  return m ? Number(m[1]) : 0;
}

/** Failed-test count from the vitest summary line only — never the passed count. */
function vitestFailedCount(out) {
  const summary = out.match(/^\s*Tests\s+(\d+)\s+failed\b/m);
  if (summary) return Number(summary[1]);
  const files = out.match(/^\s*Test Files\s+(\d+)\s+failed\b/m);
  if (files && Number(files[1]) > 0) return 1;
  return 0;
}

function assertMutationApplied(check, label) {
  if (!check()) throw new Error(`mutation not applied: ${label}`);
}

function assertExpectedFailures({ failN, failLabels, expectedFailCount, expectedFailLabels, label }) {
  if (failN !== expectedFailCount) {
    throw new Error(`expected ${expectedFailCount} failed test(s), parsed ${failN}`);
  }
  for (const exp of expectedFailLabels) {
    if (!failLabels.includes(exp)) {
      throw new Error(`missing FAIL label: ${exp}`);
    }
  }
}

/** @type {Array<{ label: string; apply: () => void; assertApplied: () => void; npmArgs: string; expectedFailCount: number; expectedFailLabels: string[] }>} */
const cases = [
  {
    label: "FAIL WO11156 helper MIN_PHOTOS lowered to 3",
    apply: () => {
      writeFileSync(RENTAL, readFileSync(RENTAL, "utf8").replace("export const MIN_PHOTOS = 4;", "export const MIN_PHOTOS = 3;"), "utf8");
    },
    assertApplied: () => assertMutationApplied(() => readFileSync(RENTAL, "utf8").includes("MIN_PHOTOS = 3"), "MIN_PHOTOS = 3"),
    npmArgs: 'shared/rental.test.ts -t "simulated threshold"',
    expectedFailCount: 1,
    expectedFailLabels: [
      "shared/rental.test.ts > privateOwnerSendToCheckProblems (WO #11156) > simulated threshold: three photos would pass only if MIN_PHOTOS were 3",
    ],
  },
  {
    label: "FAIL WO11156 helper registration paper check removed",
    apply: () => {
      const needle = '["registration card", input.registrationDocUrl], ';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("registration doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    assertApplied: () => assertMutationApplied(() => !readFileSync(RENTAL, "utf8").includes('["registration card", input.registrationDocUrl]'), "registration line gone"),
    npmArgs: 'shared/rental.test.ts -t "WO11156 registration card missing alone"',
    expectedFailCount: 1,
    expectedFailLabels: [
      "shared/rental.test.ts > privateOwnerSendToCheckProblems (WO #11156) > WO11156 registration card missing alone",
    ],
  },
  {
    label: "FAIL WO11156 helper insurance paper check removed",
    apply: () => {
      const needle = ' ["insurance card", input.insuranceDocUrl],';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("insurance doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    assertApplied: () => assertMutationApplied(() => !readFileSync(RENTAL, "utf8").includes('["insurance card", input.insuranceDocUrl]'), "insurance line gone"),
    npmArgs: 'shared/rental.test.ts -t "WO11156 insurance card is missing when omitted alone"',
    expectedFailCount: 1,
    expectedFailLabels: [
      "shared/rental.test.ts > privateOwnerSendToCheckProblems (WO #11156) > WO11156 insurance card is missing when omitted alone",
    ],
  },
  {
    label: "FAIL WO11156 helper inspection paper check removed",
    apply: () => {
      const needle = ' ["inspection certificate", input.inspectionDocUrl], ';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("inspection doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    assertApplied: () => assertMutationApplied(() => !readFileSync(RENTAL, "utf8").includes('["inspection certificate", input.inspectionDocUrl]'), "inspection line gone"),
    npmArgs: 'shared/rental.test.ts -t "WO11156 inspection certificate missing alone"',
    expectedFailCount: 1,
    expectedFailLabels: [
      "shared/rental.test.ts > privateOwnerSendToCheckProblems (WO #11156) > WO11156 inspection certificate missing alone",
    ],
  },
  {
    label: "FAIL WO11156 helper ownership paper check removed",
    apply: () => {
      const needle = ' ["proof of ownership or the owner\'s permission", input.ownershipDocUrl],';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("ownership doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    assertApplied: () => assertMutationApplied(() => !readFileSync(RENTAL, "utf8").includes("proof of ownership or the owner's permission"), "ownership line gone"),
    npmArgs: 'shared/rental.test.ts -t "WO11156 proof of ownership"',
    expectedFailCount: 1,
    expectedFailLabels: [
      "shared/rental.test.ts > privateOwnerSendToCheckProblems (WO #11156) > WO11156 proof of ownership or the owner's permission is missing alone",
    ],
  },
  {
    label: "FAIL WO11156 server createOwnerCar gate removed",
    apply: () => {
      writeFileSync(
        OWNERS,
        readFileSync(OWNERS, "utf8").replace(
          /if \(submissionProblems\.length\) \{\s*throw new RentalError\(submissionProblems\.join\(" "\), 400, submissionProblems\);\s*\}/,
          "/* gate removed for mutation guard */",
        ),
        "utf8",
      );
    },
    assertApplied: () => assertMutationApplied(() => readFileSync(OWNERS, "utf8").includes("gate removed for mutation guard"), "createOwnerCar gate comment"),
    npmArgs: 'server/rental/createOwnerCar.test.ts -t "bare submit is refused"',
    expectedFailCount: 1,
    expectedFailLabels: [
      "server/rental/createOwnerCar.test.ts > createOwnerCar (WO #11156) > repro: bare submit is refused with every missing photo and paper named",
    ],
  },
];

let failures = 0;
console.log(`WO #11156 mutation guard — cwd ${ROOT} — cases ${cases.length}`);

try {
  for (const c of cases) {
    restoreAll();
    c.apply();
    try {
      c.assertApplied();
    } catch (e) {
      failures += 1;
      console.log(`  ❌ ${c.label} — ${e.message}`);
      continue;
    }
    const red = runVitest(c.npmArgs);
    const failN = vitestFailedCount(red.out);
    const failLabels = vitestFailLabels(red.out);
    if (red.code === 0 || failN === 0) {
      failures += 1;
      console.log(`  ❌ ${c.label} — vitest unexpectedly passed (exit ${red.code}, failed count ${failN})`);
      console.log(red.out.slice(-1200));
      continue;
    }
    try {
      assertExpectedFailures({
        failN,
        failLabels,
        expectedFailCount: c.expectedFailCount,
        expectedFailLabels: c.expectedFailLabels,
        label: c.label,
      });
    } catch (e) {
      failures += 1;
      console.log(`  ❌ ${c.label} — ${e.message}`);
      console.log(`     cmd: npm test -- --run ${c.npmArgs}`);
      console.log(`     exit: ${red.code} · failed cases: ${failN}`);
      for (const lab of failLabels) console.log(`     vitest FAIL: ${lab}`);
      continue;
    }
    console.log(`  ✅ ${c.label}`);
    console.log(`     cmd: npm test -- --run ${c.npmArgs}`);
    console.log(`     exit: ${red.code} · failed cases: ${failN}`);
    for (const lab of c.expectedFailLabels) console.log(`     vitest FAIL: ${lab}`);

    restoreAll();
    const green = runVitest(c.npmArgs);
    if (green.code !== 0) {
      failures += 1;
      console.log(`  ❌ ${c.label} — restored run did not pass (exit ${green.code})`);
      console.log(green.out.slice(-800));
      continue;
    }
    console.log(`     restored green: ${vitestPassedCount(green.out)} passed, exit 0`);
  }
} finally {
  restoreAll();
  console.log(`restored tracked production files (${cases.length} restore pass(es) this run)`);
}

if (failures > 0) {
  console.error(`\n❌ ${failures}/${cases.length} mutation cases did not behave as expected`);
  process.exit(1);
}
console.log(`\n✅ ${cases.length}/${cases.length} mutation cases failed vitest as expected`);
process.exit(0);