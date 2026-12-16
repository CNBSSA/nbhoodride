#!/usr/bin/env node
/**
 * WO #11156 Keith Gate 1 — NOT in CI. Temporarily mutates tracked sources,
 * runs the permanent bite tests expecting failure, then restores via git.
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

let restored = 0;

function restoreAll() {
  for (const [file, text] of originals) {
    writeFileSync(file, text, "utf8");
  }
  execSync("git checkout -- shared/rental.ts server/rental/owners.ts", { cwd: ROOT, stdio: "pipe" });
  restored += 1;
}

function runVitest(args) {
  return execSync(`npm test -- --run ${args}`, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    shell: "/bin/bash",
  });
}

function vitestFailed(args) {
  try {
    const out = runVitest(args);
    return { failed: false, out };
  } catch (err) {
    const out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    return { failed: true, out };
  }
}

/** @type {Array<{ label: string; apply: () => void; npmArgs: string }>} */
const cases = [
  {
    label: "FAIL WO11156 helper MIN_PHOTOS lowered to 3",
    apply: () => {
      writeFileSync(RENTAL, readFileSync(RENTAL, "utf8").replace("export const MIN_PHOTOS = 4;", "export const MIN_PHOTOS = 3;"), "utf8");
    },
    npmArgs: 'shared/rental.test.ts -t "simulated threshold"',
  },
  {
    label: "FAIL WO11156 helper registration paper check removed",
    apply: () => {
      const needle = '["registration card", input.registrationDocUrl], ';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("registration doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    npmArgs: 'shared/rental.test.ts -t "WO11156 registration card missing alone"',
  },
  {
    label: "FAIL WO11156 helper insurance paper check removed",
    apply: () => {
      const needle = ' ["insurance card", input.insuranceDocUrl],';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("insurance doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    npmArgs: 'shared/rental.test.ts -t "WO11156 insurance card is missing when omitted alone"',
  },
  {
    label: "FAIL WO11156 helper inspection paper check removed",
    apply: () => {
      const needle = ' ["inspection certificate", input.inspectionDocUrl], ';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("inspection doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    npmArgs: 'shared/rental.test.ts -t "WO11156 inspection certificate missing alone"',
  },
  {
    label: "FAIL WO11156 helper ownership paper check removed",
    apply: () => {
      const needle = ' ["proof of ownership or the owner\'s permission", input.ownershipDocUrl],';
      const t = readFileSync(RENTAL, "utf8");
      if (!t.includes(needle)) throw new Error("ownership doc needle missing from rental.ts");
      writeFileSync(RENTAL, t.replace(needle, ""), "utf8");
    },
    npmArgs: 'shared/rental.test.ts -t "WO11156 proof of ownership"',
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
    npmArgs: 'server/rental/createOwnerCar.test.ts -t "bare submit is refused"',
  },
];

let failures = 0;
console.log(`WO #11156 mutation guard — cwd ${ROOT} — cases ${cases.length}`);

try {
  for (const c of cases) {
    restoreAll();
    c.apply();
    const { failed, out } = vitestFailed(c.npmArgs);
    if (failed) {
      console.log(`  ✅ ${c.label}`);
    } else {
      failures += 1;
      console.log(`  ❌ ${c.label} — vitest unexpectedly passed`);
      console.log(out.slice(-1200));
    }
  }
} finally {
  restoreAll();
  console.log(`restored tracked production files (${restored} restore pass(es) this run)`);
}

if (failures > 0) {
  console.error(`\n❌ ${failures}/${cases.length} mutation cases did not FAIL vitest`);
  process.exit(1);
}
console.log(`\n✅ ${cases.length}/${cases.length} mutation cases failed vitest as expected`);
process.exit(0);