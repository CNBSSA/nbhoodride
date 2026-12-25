#!/usr/bin/env node
/**
 * WO #11156 Keith Gate 1 — NOT in CI. Temporarily mutates tracked sources,
 * runs the permanent bite tests expecting failure, then restores from the
 * snapshot taken at start (no git checkout — safe with uncommitted work).
 *
 *   node scripts/wo-11156-mutation-guard.mjs
 *   cwd: repo root · exit 0 only if every case FAILed as expected · restore count = cases + render leg
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RENTAL = path.join(ROOT, "shared/rental.ts");
const OWNERS = path.join(ROOT, "server/rental/owners.ts");
const RENDER_TEST = path.join(ROOT, "client/src/components/rental/ownerSendChecklist.node.test.ts");

const originals = new Map([
  [RENTAL, readFileSync(RENTAL, "utf8")],
  [OWNERS, readFileSync(OWNERS, "utf8")],
]);

const renderTestOriginal = readFileSync(RENDER_TEST, "utf8");

const DISABLED_PARSER_LIVE =
  'const sendDisabled = /(?:^|\\s)disabled(?:="")?(?=\\s|>)/.test(sendTag.replace(/\\bdisabled:[^\\s"]+/g, ""));';
const DISABLED_PARSER_MUT =
  'const sendDisabled = false && /(?:^|\\s)disabled(?:="")?(?=\\s|>)/.test(sendTag.replace(/\\bdisabled:[^\\s"]+/g, ""));';

function restoreAll() {
  for (const [file, text] of originals) {
    writeFileSync(file, text, "utf8");
  }
}

function restoreRenderTest() {
  writeFileSync(RENDER_TEST, renderTestOriginal, "utf8");
}

function runVitest(args) {
  const cmd = `npm test -- --run ${args}`;
  try {
    const out = execSync(cmd, {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      shell: "/bin/bash",
    });
    return { cmd, code: 0, out };
  } catch (err) {
    const out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    return { cmd, code: err.status ?? 1, out };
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

/** Parse vitest summary counts from the Tests line only (never Test Files). */
function vitestCounts(out, { requireFailed = false, requirePassed = false } = {}) {
  const failedM = out.match(/^\s*Tests\s+(\d+)\s+failed\b/m);
  const passedM = out.match(/Tests\s+(\d+)\s+passed\b/);
  const skippedM = out.match(/(\d+)\s+skipped\b/);
  const failed = failedM ? Number(failedM[1]) : 0;
  const passed = passedM ? Number(passedM[1]) : 0;
  const skipped = skippedM ? Number(skippedM[1]) : 0;
  if (requireFailed && !failedM) {
    throw new Error(`could not parse failed test count from vitest Tests summary:\n${out.slice(-2500)}`);
  }
  if (requirePassed && !passedM) {
    throw new Error(`could not parse passed test count from vitest Tests summary:\n${out.slice(-2500)}`);
  }
  return { failed, passed, skipped };
}

function assertMutationApplied(check, label) {
  if (!check()) throw new Error(`mutation not applied: ${label}`);
}

function assertExpectedFailures({ failN, failLabels, expectedFailCount, expectedFailLabels }) {
  if (failN !== expectedFailCount) {
    throw new Error(`expected ${expectedFailCount} failed test(s), parsed ${failN}`);
  }
  for (const exp of expectedFailLabels) {
    if (!failLabels.includes(exp)) {
      throw new Error(`missing FAIL label: ${exp}`);
    }
  }
}

function assertExpectedGreen({ passN, expectedPassCount }) {
  if (passN !== expectedPassCount) {
    throw new Error(`expected ${expectedPassCount} passed test(s) after restore, parsed ${passN}`);
  }
}

function logCaseResult({
  label,
  cwd,
  redCmd,
  redCode,
  redCounts,
  failLabels,
  greenCmd,
  greenCode,
  greenPassN,
}) {
  console.log(`  ✅ ${label}`);
  console.log(`     cwd: ${cwd}`);
  console.log(`     RED cmd: ${redCmd}`);
  console.log(`     RED exit: ${redCode} · failed: ${redCounts.failed} · passed: ${redCounts.passed} · skipped: ${redCounts.skipped}`);
  for (const lab of failLabels) console.log(`     vitest FAIL: ${lab}`);
  console.log(`     restored cmd: ${greenCmd}`);
  console.log(`     restored exit: ${greenCode} · passed: ${greenPassN}`);
}

/** @type {Array<{ label: string; apply: () => void; assertApplied: () => void; npmArgs: string; expectedFailCount: number; expectedFailLabels: string[]; expectedGreenPassCount: number }>} */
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
    expectedGreenPassCount: 1,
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
    expectedGreenPassCount: 1,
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
    expectedGreenPassCount: 1,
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
    expectedGreenPassCount: 1,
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
    expectedGreenPassCount: 1,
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
    expectedGreenPassCount: 1,
  },
];

const renderLeg = {
  label: "FAIL WO11156 OwnerCarForm render sendDisabled parser neutralized",
  npmArgsRed: 'client/src/components/rental/ownerSendChecklist.node.test.ts -t "five checklist gaps"',
  npmArgsGreen: "client/src/components/rental/ownerSendChecklist.node.test.ts",
  expectedFailCount: 1,
  expectedFailLabels: [
    "client/src/components/rental/ownerSendChecklist.node.test.ts > OwnerCarForm send checklist (WO #11156) > five checklist gaps when no photos and no papers; Send disabled",
  ],
  expectedGreenPassCount: 4,
};

let failures = 0;
console.log(`WO #11156 mutation guard — cwd ${ROOT} — helper/server cases ${cases.length} + render leg`);

function runOneCase(c) {
  restoreAll();
  c.apply();
  try {
    c.assertApplied();
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${c.label} — ${e.message}`);
    return;
  }
  const red = runVitest(c.npmArgs);
  let redCounts;
  try {
    redCounts = vitestCounts(red.out, { requireFailed: true });
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${c.label} — ${e.message}`);
    return;
  }
  const failLabels = vitestFailLabels(red.out);
  if (red.code === 0 || redCounts.failed === 0) {
    failures += 1;
    console.log(`  ❌ ${c.label} — vitest unexpectedly passed (exit ${red.code}, failed count ${redCounts.failed})`);
    console.log(red.out.slice(-1200));
    return;
  }
  try {
    assertExpectedFailures({
      failN: redCounts.failed,
      failLabels,
      expectedFailCount: c.expectedFailCount,
      expectedFailLabels: c.expectedFailLabels,
    });
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${c.label} — ${e.message}`);
    console.log(`     cwd: ${ROOT}`);
    console.log(`     RED cmd: ${red.cmd}`);
    console.log(`     RED exit: ${red.code} · failed: ${redCounts.failed} · passed: ${redCounts.passed} · skipped: ${redCounts.skipped}`);
    for (const lab of failLabels) console.log(`     vitest FAIL: ${lab}`);
    return;
  }

  restoreAll();
  const green = runVitest(c.npmArgs);
  let greenPassN;
  try {
    greenPassN = vitestCounts(green.out, { requirePassed: true }).passed;
    assertExpectedGreen({ passN: greenPassN, expectedPassCount: c.expectedGreenPassCount });
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${c.label} — ${e.message}`);
    console.log(green.out.slice(-800));
    return;
  }
  if (green.code !== 0) {
    failures += 1;
    console.log(`  ❌ ${c.label} — restored run did not pass (exit ${green.code})`);
    console.log(green.out.slice(-800));
    return;
  }
  logCaseResult({
    label: c.label,
    cwd: ROOT,
    redCmd: red.cmd,
    redCode: red.code,
    redCounts,
    failLabels: c.expectedFailLabels,
    greenCmd: green.cmd,
    greenCode: green.code,
    greenPassN,
  });
}

function runRenderLeg() {
  console.log("\n— RED-first render leg (OwnerCarForm) —");
  restoreRenderTest();
  const t = readFileSync(RENDER_TEST, "utf8");
  if (!t.includes(DISABLED_PARSER_LIVE)) {
    failures += 1;
    console.log(`  ❌ ${renderLeg.label} — disabled parser needle missing from ownerSendChecklist.node.test.ts`);
    return;
  }
  writeFileSync(RENDER_TEST, t.replace(DISABLED_PARSER_LIVE, DISABLED_PARSER_MUT), "utf8");
  try {
    assertMutationApplied(
      () => readFileSync(RENDER_TEST, "utf8").includes(DISABLED_PARSER_MUT) && !readFileSync(RENDER_TEST, "utf8").includes(DISABLED_PARSER_LIVE),
      "sendDisabled parser mutation",
    );
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${renderLeg.label} — ${e.message}`);
    restoreRenderTest();
    return;
  }

  const red = runVitest(renderLeg.npmArgsRed);
  let redCounts;
  try {
    redCounts = vitestCounts(red.out, { requireFailed: true });
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${renderLeg.label} — ${e.message}`);
    restoreRenderTest();
    return;
  }
  const failLabels = vitestFailLabels(red.out);
  if (red.code === 0 || redCounts.failed === 0) {
    failures += 1;
    console.log(`  ❌ ${renderLeg.label} — vitest unexpectedly passed (exit ${red.code}, failed count ${redCounts.failed})`);
    console.log(red.out.slice(-1200));
    restoreRenderTest();
    return;
  }
  try {
    assertExpectedFailures({
      failN: redCounts.failed,
      failLabels,
      expectedFailCount: renderLeg.expectedFailCount,
      expectedFailLabels: renderLeg.expectedFailLabels,
    });
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${renderLeg.label} — ${e.message}`);
    console.log(`     cwd: ${ROOT}`);
    console.log(`     RED cmd: ${red.cmd}`);
    console.log(`     RED exit: ${red.code} · failed: ${redCounts.failed} · passed: ${redCounts.passed} · skipped: ${redCounts.skipped}`);
    for (const lab of failLabels) console.log(`     vitest FAIL: ${lab}`);
    restoreRenderTest();
    return;
  }

  restoreRenderTest();
  const green = runVitest(renderLeg.npmArgsGreen);
  let greenPassN;
  try {
    greenPassN = vitestCounts(green.out, { requirePassed: true }).passed;
    assertExpectedGreen({ passN: greenPassN, expectedPassCount: renderLeg.expectedGreenPassCount });
  } catch (e) {
    failures += 1;
    console.log(`  ❌ ${renderLeg.label} — ${e.message}`);
    console.log(green.out.slice(-800));
    return;
  }
  if (green.code !== 0) {
    failures += 1;
    console.log(`  ❌ ${renderLeg.label} — restored run did not pass (exit ${green.code})`);
    console.log(green.out.slice(-800));
    return;
  }
  logCaseResult({
    label: renderLeg.label,
    cwd: ROOT,
    redCmd: red.cmd,
    redCode: red.code,
    redCounts,
    failLabels: renderLeg.expectedFailLabels,
    greenCmd: green.cmd,
    greenCode: green.code,
    greenPassN,
  });
}

try {
  runRenderLeg();
  console.log("\n— helper / server mutation cases —");
  for (const c of cases) {
    runOneCase(c);
  }
} finally {
  restoreAll();
  restoreRenderTest();
  console.log(`\nrestored tracked production files (${cases.length} helper/server restore pass(es)) and render test snapshot (1 render leg)`);
}

const totalCases = cases.length + 1;
if (failures > 0) {
  console.error(`\n❌ ${failures}/${totalCases} mutation cases did not behave as expected`);
  process.exit(1);
}
console.log(`\n✅ ${totalCases}/${totalCases} mutation cases failed vitest as expected`);
process.exit(0);