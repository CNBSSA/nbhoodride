#!/usr/bin/env node
/**
 * Work #11376 — executed SOURCE mutations over the licence-reuse modules.
 * Restores every file after each leg. Local vitest only; not CI.
 *
 * Usage: node scripts/e2e/wo11376-mutations.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const runVitest = () => {
  const r = spawnSync("npx", ["vitest", "run", "shared/driverLicenceReuse.test.ts", "server/rental/renters.test.ts"], {
    cwd: root, encoding: "utf8", env: process.env,
  });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
};

const summarize = (out, code) => {
  const lines = out.split("\n").filter((l) =>
    /FAIL |✓ |× |failed|passed|skipped|Test Files|Tests |Error:|AssertionError|ECONNREFUSED|expected|received/i.test(l),
  );
  return `exit=${code}; ${lines.slice(0, 24).join(" | ")}`;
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
  if (typeof leg.mutate === "function") {
    mutated = leg.mutate(original);
  } else {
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
  let actual, detail;
  try {
    const { code, out } = runVitest();
    actual = code === 0 ? "PASS" : "FAIL";
    detail = summarize(out, code);
  } finally {
    writeFileSync(abs, original);
    const verify = readFileSync(abs, "utf8");
    if (verify !== original) {
      actual = "ERROR";
      detail = "RESTORE FAILED";
    }
  }
  const ok = actual === leg.expect;
  results.push({ name: leg.name, expect: leg.expect, actual, ok, detail });
  console.log(`${ok ? "OK" : "BAD"} ${leg.name}: expect ${leg.expect} got ${actual}`);
  console.log(`  ${detail}`);
}

// Final restore proof: green suite on clean tree
const final = runVitest();
console.log(`\nRESTORE PROOF: vitest exit=${final.code}`);
console.log(final.out.split("\n").filter((l) => /Test Files|Tests /.test(l)).join("\n"));
console.log(summarize(final.out, final.code));

const failedLegs = results.filter((r) => !r.ok);
const summary = {
  legs: results.length,
  expectedFailGotFail: results.filter((r) => r.expect === "FAIL" && r.actual === "FAIL").length,
  errors: results.filter((r) => r.actual === "ERROR").length,
  bad: failedLegs.length,
  restoreProofExit: final.code,
};
console.log("\nSUMMARY", JSON.stringify(summary, null, 2));
process.exit(failedLegs.length || final.code !== 0 ? 1 : 0);
