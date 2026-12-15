/**
 * WO #11375 cure 4 — verbatim mutation pins (Keith Gate 1 blocker 5).
 * Mutate → vitest → restore; print OLD/NEW, FAIL labels, counts, sha256.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const SHARED = "shared/rentalPaymentConsent.ts";

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function runVitest() {
  const r = spawnSync("npx", ["vitest", "run", "shared/rentalPaymentConsent.test.ts", "shared/rental.test.ts"], {
    encoding: "utf8",
    env: process.env,
  });
  const out = `${r.stdout || ""}\n${r.stderr || ""}`;
  const passedM = out.match(/(\d+)\s+passed/);
  const failedM = out.match(/(\d+)\s+failed/);
  const failLabels = [];
  for (const line of out.split("\n")) {
    if (/^\s*×/.test(line) || /FAIL\s/.test(line) || /AssertionError/.test(line)) failLabels.push(line.trim());
    if (/^\s*(expected|received|Expected|Received)\b/.test(line)) failLabels.push(line.trim());
    if (/❯\s+.*\.ts:/.test(line)) failLabels.push(line.trim());
    if (/^\s*\d+\)\s+/.test(line)) failLabels.push(line.trim());
  }
  // Also capture vitest "FAIL  path > suite > test" style
  for (const line of out.split("\n")) {
    if (/FAIL\s+shared\//.test(line) || /×\s+/.test(line)) {
      if (!failLabels.includes(line.trim())) failLabels.push(line.trim());
    }
  }
  return {
    code: r.status ?? 1,
    passed: passedM ? Number(passedM[1]) : null,
    failed: failedM ? Number(failedM[1]) : 0,
    failLabels: failLabels.slice(0, 60),
    summaryLine: out.split("\n").filter((l) => /Test Files|Tests\s/.test(l)).join(" | "),
    fullOut: out,
  };
}

const mutations = [
  {
    id: "M1-settlement-beyondDeposit",
    pin: "settlement recovery beyondDeposit exact match",
    old: "  if (!amountsMatch(c.beyondDeposit, owed.beyondDeposit)) {\n    return `Consent must name the remaining card charge of ${money(owed.beyondDeposit)} exactly.`;\n  }",
    new: "  if (!amountsMatch(c.beyondDeposit, owed.beyondDeposit + 0.01)) {\n    return `Consent must name the remaining card charge of ${money(owed.beyondDeposit)} exactly.`;\n  }",
  },
  {
    id: "M2-driver-return-owedTotal",
    pin: "driver return owedTotal exact match (damage)",
    old: "  if (!amountsMatch(c.owedTotal, owed.owedTotal)) {\n    return `Consent must name the return total of ${money(owed.owedTotal)} exactly.`;\n  }",
    new: "  if (!amountsMatch(c.owedTotal, owed.owedTotal + 1)) {\n    return `Consent must name the return total of ${money(owed.owedTotal)} exactly.`;\n  }",
  },
  {
    id: "M3-identity-chargeableSavedCard",
    pin: "identity/outage shown=chargeable (no default/first fallback)",
    old: "  if (!chargeablePaymentMethodId) return null;\n  return methods.find((m) => m.id === chargeablePaymentMethodId) ?? null;",
    new: "  if (!chargeablePaymentMethodId) return methods[0] ?? null;\n  return methods.find((m) => m.id === chargeablePaymentMethodId) ?? methods[0] ?? null;",
  },
  {
    id: "M4-weekly-rent",
    pin: "weekly rent consent exact match",
    old: "  if (!amountsMatch(c.weeklyRent, weekly)) {\n    return `Consent must name the weekly rent of ${money(weekly)} exactly.`;\n  }",
    new: "  if (!amountsMatch(c.weeklyRent, weekly + 10)) {\n    return `Consent must name the weekly rent of ${money(weekly)} exactly.`;\n  }",
  },
  {
    id: "M5-collection-rentalTotal",
    pin: "collection rentalTotal exact match",
    old: "  if (!amountsMatch(c.rentalTotal, quote.rentalTotal)) {\n    return `Consent must name the rental charge of ${money(quote.rentalTotal)} exactly. Refresh the quote and try again.`;\n  }",
    new: "  if (!amountsMatch(c.rentalTotal, Number(quote.rentalTotal) - 1)) {\n    return `Consent must name the rental charge of ${money(quote.rentalTotal)} exactly. Refresh the quote and try again.`;\n  }",
  },
  {
    id: "M6-damage-fromCard",
    pin: "damage/return fromCard exact match",
    old: "  if (!amountsMatch(c.fromCard, owed.fromCard)) {\n    return `Consent must name the card charge of ${money(owed.fromCard)} exactly.`;\n  }",
    new: "  if (!amountsMatch(c.fromCard, owed.fromCard + 5)) {\n    return `Consent must name the card charge of ${money(owed.fromCard)} exactly.`;\n  }",
  },
];

const baselineSha = sha256(SHARED);
console.log(`BASELINE sha256(${SHARED})=${baselineSha}`);
const baseline = runVitest();
console.log(`BASELINE tests: ${baseline.summaryLine} code=${baseline.code} passed=${baseline.passed} failed=${baseline.failed}`);

for (const m of mutations) {
  const original = readFileSync(SHARED, "utf8");
  const occurrences = original.split(m.old).length - 1;
  if (occurrences !== 1) {
    console.log(`\n### ${m.id} SKIP — OLD occurs ${occurrences} times`);
    console.log(`PIN: ${m.pin}`);
    console.log("OLD (verbatim sought):\n" + m.old);
    continue;
  }
  writeFileSync(SHARED, original.replace(m.old, m.new));
  const mutSha = sha256(SHARED);
  const mut = runVitest();
  writeFileSync(SHARED, original);
  const restSha = sha256(SHARED);
  const rest = runVitest();
  console.log(`\n### ${m.id}`);
  console.log(`PIN: ${m.pin}`);
  console.log("OLD (verbatim):\n" + m.old);
  console.log("NEW (verbatim):\n" + m.new);
  console.log(`mutated sha256=${mutSha}`);
  console.log(`mutated tests: ${mut.summaryLine} code=${mut.code} passed=${mut.passed} failed=${mut.failed}`);
  console.log("mutated FAIL labels (full):");
  if (mut.failLabels.length) {
    for (const l of mut.failLabels) console.log("  " + l);
  } else {
    // Dump assertion-bearing lines from full output
    const lines = mut.fullOut.split("\n").filter((l) => /FAIL|×|AssertionError|expected|received|❯/.test(l));
    for (const l of lines.slice(0, 40)) console.log("  " + l);
  }
  console.log(`restored sha256=${restSha} (match baseline=${restSha === baselineSha})`);
  console.log(`restored tests: ${rest.summaryLine} code=${rest.code} passed=${rest.passed} failed=${rest.failed}`);
}

console.log(`\nFINAL sha256(${SHARED})=${sha256(SHARED)} (baseline match=${sha256(SHARED) === baselineSha})`);
