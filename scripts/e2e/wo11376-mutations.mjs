#!/usr/bin/env node
/**
 * Work #11376 — executed SOURCE mutations over the licence-reuse modules.
 * Restores every file after each leg. Local vitest only; not CI.
 *
 * Usage: node scripts/e2e/wo11376-mutations.mjs
 *
 * Output policy (Keith Gate 1 cure 2): every FAIL/ERROR label and every
 * failed/passed/skipped count is printed in full — no truncated detail.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const VITEST_ARGS = ["vitest", "run", "shared/driverLicenceReuse.test.ts", "server/rental/renters.test.ts", "--reporter=verbose"];
const VITEST_CMD = `npx ${VITEST_ARGS.join(" ")}`;

const runVitest = () => {
  const r = spawnSync("npx", VITEST_ARGS, {
    cwd: root, encoding: "utf8", env: process.env,
  });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
};

/** Full labels + counts — never slice. Runner banners are optional noise. */
const reportVitest = (out, code) => {
  const lines = out.split("\n");
  const failLabels = lines.filter((l) => /^\s*(FAIL|×|x)\b/i.test(l.trim()) || /AssertionError|Error:/.test(l));
  const passLabels = lines.filter((l) => /^\s*✓/.test(l));
  // Vitest verbose skip marker only — never treat assertion diffs ("- Expected") as skips.
  const skipLabels = lines.filter((l) => /^\s*[↓⊘]\b/.test(l));
  const countLines = lines.filter((l) => /Test Files|Tests\s/.test(l));
  const counts = { failed: null, passed: null, skipped: null };
  for (const l of countLines) {
    const failed = l.match(/(\d+)\s+failed/);
    const passed = l.match(/(\d+)\s+passed/);
    const skipped = l.match(/(\d+)\s+skipped/);
    if (failed) counts.failed = Number(failed[1]);
    if (passed) counts.passed = Number(passed[1]);
    if (skipped) counts.skipped = Number(skipped[1]);
  }
  // Vitest "Tests  N passed (N)" with no failed/skipped → treat missing as 0 when a Tests line exists.
  if (countLines.some((l) => /^\s*Tests\s/.test(l))) {
    if (counts.failed == null && /passed/.test(countLines.join("\n"))) counts.failed = 0;
    if (counts.skipped == null) counts.skipped = 0;
  }
  return {
    exit: code,
    counts,
    failLabels,
    passLabels,
    skipLabels,
    countLines,
  };
};

const printReport = (tag, report) => {
  console.log(`${tag} command: ${VITEST_CMD}`);
  console.log(`${tag} cwd: ${root}`);
  console.log(`${tag} exit: ${report.exit}`);
  console.log(`${tag} counts: failed=${report.counts.failed} passed=${report.counts.passed} skipped=${report.counts.skipped}`);
  for (const l of report.countLines) console.log(`${tag} count-line: ${l.trim()}`);
  for (const l of report.failLabels) console.log(`${tag} FAIL/ERROR-label: ${l.trim()}`);
  for (const l of report.passLabels) console.log(`${tag} PASS-label: ${l.trim()}`);
  for (const l of report.skipLabels) console.log(`${tag} SKIP-label: ${l.trim()}`);
};

const legs = [
  {
    name: "gate: approved eligibility always false (p.approvalStatus)",
    file: "shared/driverLicenceReuse.ts",
    old: "if (p.approvalStatus !== \"approved\") return { eligible: false, reason: \"unapproved\" };",
    new: "if (true) return { eligible: false, reason: \"unapproved\" }; // MUTATION",
    expect: "FAIL",
  },
  {
    name: "gate: suspended treated as eligible (p.isSuspended)",
    file: "shared/driverLicenceReuse.ts",
    old: "if (p.isSuspended) return { eligible: false, reason: \"suspended\" };",
    new: "if (false && p.isSuspended) return { eligible: false, reason: \"suspended\" }; // MUTATION",
    expect: "FAIL",
  },
  {
    name: "path shape: accept any non-empty string",
    file: "shared/driverLicenceReuse.ts",
    old: "if (!text) return null;\n  let pathname: string;",
    new: "if (!text) return null;\n  if (text) return `/api/objects/db-upload/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee`; // MUTATION\n  let pathname: string;",
    expect: "FAIL",
  },
  {
    name: "usableLicenceNumber: truncate then validate (reintroduces Keith overlong bug)",
    file: "shared/driverLicenceReuse.ts",
    old: "const n = String(raw ?? \"\").trim().toUpperCase();\n  if (n.length > 20) return null;\n  return /^[A-Z0-9-]{4,20}$/.test(n) ? n : null;",
    new: "const n = String(raw ?? \"\").trim().toUpperCase().slice(0, 20); // MUTATION truncate\n  return /^[A-Z0-9-]{4,20}$/.test(n) ? n : null;",
    expect: "FAIL",
  },
  {
    name: "saveRenterFacts: skip driver fallback block",
    file: "server/rental/renters.ts",
    old: "if (needNumberFallback || needImageFallback) {\n    try {\n      reused = await resolveReusableDriverLicence(userId);",
    new: "if (needNumberFallback || needImageFallback) {\n    try {\n      reused = null; // MUTATION skip save reuse\n      if (false) reused = await resolveReusableDriverLicence(userId);",
    expect: "FAIL",
  },
  {
    name: "renterSelfPayload: never surface driver licence",
    file: "server/rental/renters.ts",
    old: "export async function renterSelfPayload(userId: string): Promise<SelfView | null> {\n  const existing = await getRenter(userId);\n  const view = renterSelfView(existing) as SelfView | null;\n  if (view?.licenceImageUrl) return view;\n\n  let reused: { licenceImageUrl: string; licenceNumber: string | null } | null = null;\n  try {\n    reused = await resolveReusableDriverLicence(userId);",
    new: "export async function renterSelfPayload(userId: string): Promise<SelfView | null> {\n  const existing = await getRenter(userId);\n  const view = renterSelfView(existing) as SelfView | null;\n  if (view?.licenceImageUrl) return view;\n\n  let reused: { licenceImageUrl: string; licenceNumber: string | null } | null = null;\n  try {\n    reused = null; // MUTATION hide driver licence on me\n    if (false) reused = await resolveReusableDriverLicence(userId);",
    expect: "FAIL",
  },
  {
    name: "renterSelfPayload: swallow all errors (reintroduces Keith catch-all bug)",
    file: "server/rental/renters.ts",
    old: "} catch (err) {\n    // Named unusable-licence RentalError only: leave me without an image so the\n    // UI asks for a re-upload; booking will name the reason via saveRenterFacts.\n    // Database / non-rental errors must propagate (Keith Gate 1).\n    if (err instanceof RentalError) return view;\n    throw err;\n  }",
    new: "} catch {\n    // MUTATION swallow everything including DB errors\n    return view;\n  }",
    expect: "FAIL",
  },
  {
    name: "resolveReusableDriverLicence: skip shape + blind-copy (never named re-upload)",
    file: "server/rental/renters.ts",
    mutate: (s) => {
      let out = s.replace(
        "if (!dbUploadLicencePath(gate.imageRaw)) {\n    throw new RentalError(DRIVER_LICENCE_REUPLOAD_MESSAGE, 400);\n  }",
        "if (false && !dbUploadLicencePath(gate.imageRaw)) {\n    throw new RentalError(DRIVER_LICENCE_REUPLOAD_MESSAGE, 400);\n  } // MUTATION",
      );
      out = out.replace(
        "try {\n    const licenceImageUrl = await verifiedStorePath(gate.imageRaw, userId, { allowPdf: true, what: \"licence photo\" });\n    return { licenceImageUrl, licenceNumber: gate.licenceNumber };\n  } catch (err) {",
        "try {\n    return { licenceImageUrl: gate.imageRaw, licenceNumber: gate.licenceNumber }; // MUTATION blind copy\n    const licenceImageUrl = await verifiedStorePath(gate.imageRaw, userId, { allowPdf: true, what: \"licence photo\" });\n    return { licenceImageUrl, licenceNumber: gate.licenceNumber };\n  } catch (err) {",
      );
      return out;
    },
    expect: "FAIL",
  },
];

const results = [];
for (const leg of legs) {
  const abs = path.join(root, leg.file);
  const original = readFileSync(abs, "utf8");
  let mutated;
  console.log(`\n===== LEG: ${leg.name} =====`);
  console.log(`file: ${leg.file}`);
  if (typeof leg.mutate === "function") {
    console.log("source change: (custom mutate — skip shape + blind-copy)");
    mutated = leg.mutate(original);
  } else {
    console.log("source change OLD:");
    console.log(leg.old);
    console.log("source change NEW:");
    console.log(leg.new);
    if (!original.includes(leg.old)) {
      results.push({ name: leg.name, expect: leg.expect, actual: "ERROR", ok: false, detail: "mutation target string not found in source" });
      console.log(`BAD ${leg.name}: expect ${leg.expect} got ERROR`);
      console.log(`  mutation target string not found in source`);
      continue;
    }
    mutated = original.replace(leg.old, leg.new);
  }
  if (mutated === original) {
    results.push({ name: leg.name, expect: leg.expect, actual: "ERROR", ok: false, detail: "mutation did not change source" });
    console.log(`BAD ${leg.name}: expect ${leg.expect} got ERROR`);
    console.log(`  mutation did not change source`);
    continue;
  }
  writeFileSync(abs, mutated);
  let actual;
  let report;
  try {
    const { code, out } = runVitest();
    actual = code === 0 ? "PASS" : "FAIL";
    report = reportVitest(out, code);
    printReport(`LEG[${leg.name}]`, report);
  } finally {
    writeFileSync(abs, original);
    const verify = readFileSync(abs, "utf8");
    if (verify !== original) {
      actual = "ERROR";
      report = { exit: -1, counts: {}, failLabels: ["RESTORE FAILED"], passLabels: [], skipLabels: [], countLines: [] };
      printReport(`LEG[${leg.name}]`, report);
    }
  }
  const ok = actual === leg.expect;
  results.push({ name: leg.name, expect: leg.expect, actual, ok, report });
  console.log(`${ok ? "OK" : "BAD"} ${leg.name}: expect ${leg.expect} got ${actual}`);
}

// Final restore proof: green suite on clean tree
console.log("\n===== RESTORE PROOF =====");
const finalRun = runVitest();
const finalReport = reportVitest(finalRun.out, finalRun.code);
printReport("RESTORE", finalReport);

const failedLegs = results.filter((r) => !r.ok);
const summary = {
  legs: results.length,
  expectedFailGotFail: results.filter((r) => r.expect === "FAIL" && r.actual === "FAIL").length,
  errors: results.filter((r) => r.actual === "ERROR").length,
  nonRedNamed: results.filter((r) => r.actual !== "FAIL" && r.actual !== "ERROR").map((r) => r.actual),
  bad: failedLegs.length,
  restoreProofExit: finalRun.code,
  restoreCounts: finalReport.counts,
};
console.log("\nSUMMARY", JSON.stringify(summary, null, 2));
process.exit(failedLegs.length || finalRun.code !== 0 ? 1 : 0);
