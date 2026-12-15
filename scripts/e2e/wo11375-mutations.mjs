/**
 * WO #11375 cure 5 — verbatim mutation pins (Keith Gate 1 blocker 2).
 * Mutate → probe full assertion text (no Chai truncate) → vitest → restore.
 * FAIL labels: complete paths/assertions with no ellipsis.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const push = (line) => {
    const t = line.trimEnd();
    if (!t.trim()) return;
    if (!failLabels.includes(t)) failLabels.push(t);
  };
  for (const line of out.split("\n")) {
    if (/^\s*[×x]/.test(line) || /FAIL\s/.test(line) || /AssertionError/.test(line)) push(line);
    if (/^\s*(expected|received|Expected|Received)\b/.test(line)) push(line);
    if (/❯\s+/.test(line)) push(line);
    if (/^\s*\d+\)\s+/.test(line)) push(line);
    if (/Error:\s+/.test(line)) push(line);
  }
  return {
    code: r.status ?? 1,
    passed: passedM ? Number(passedM[1]) : null,
    failed: failedM ? Number(failedM[1]) : 0,
    failLabels: failLabels.slice(0, 80),
    summaryLine: out.split("\n").filter((l) => /Test Files|Tests\s/.test(l)).join(" | "),
    fullOut: out,
  };
}

/** Direct probe: import mutated module and print COMPLETE return / value (no Chai truncate). */
function probeFullAssertion(id) {
  const probes = {
    "M1-settlement-beyondDeposit": `
      import { validateSettlementRecoveryConsent, buildSettlementRecoveryConsent } from ${JSON.stringify(join(process.cwd(), SHARED))};
      const owed = { extrasTotal: 200, fromDeposit: 150, depositReleased: 0, beyondDeposit: 50 };
      const c = buildSettlementRecoveryConsent(owed, { last4: "4242", brand: "visa" });
      const err = validateSettlementRecoveryConsent(c, owed);
      console.log("FULL_ASSERTION_PATH=shared/rentalPaymentConsent.test.ts > settlement recovery consent (cure 4) > validates and stores exact settlement figures");
      console.log("FULL_ASSERTION_EXPECTED_null_got=" + JSON.stringify(err));
    `,
    "M2-driver-return-owedTotal": `
      import { validateDriverReturnConsent, buildDriverReturnConsent } from ${JSON.stringify(join(process.cwd(), SHARED))};
      const owed = { damageAmount: 75, lateCharge: 0, owedTotal: 75, fromEarnings: 50, fromCard: 25 };
      const c = buildDriverReturnConsent(owed, { last4: "4242", brand: "visa" });
      const err = validateDriverReturnConsent(c, owed);
      console.log("FULL_ASSERTION_PATH=shared/rentalPaymentConsent.test.ts > driver return consent (cure 4) > validates and stores exact return split");
      console.log("FULL_ASSERTION_EXPECTED_null_got=" + JSON.stringify(err));
    `,
    "M3-identity-chargeableSavedCard": `
      import { chargeableSavedCard } from ${JSON.stringify(join(process.cwd(), SHARED))};
      const methods = [
        { id: "pm_a", brand: "visa", last4: "1111", expMonth: 1, expYear: 2030, isDefault: true },
        { id: "pm_b", brand: "mastercard", last4: "2222", expMonth: 2, expYear: 2031, isDefault: false },
      ];
      const got = chargeableSavedCard(methods, null);
      console.log("FULL_ASSERTION_PATH=shared/rentalPaymentConsent.test.ts > chargeableSavedCard — rental shown = chargeable (no fallback) > returns only the exact chargeable id");
      console.log("FULL_ASSERTION_EXPECTED_null_got=" + JSON.stringify(got));
    `,
    "M4-weekly-rent": `
      import { validateDriverRentConsent, buildDriverRentConsent } from ${JSON.stringify(join(process.cwd(), SHARED))};
      const quote = { weeklyRent: 260, weeks: 1 };
      const c = buildDriverRentConsent(quote, false, { last4: "4242", brand: "visa" });
      const err = validateDriverRentConsent(c, quote, false);
      console.log("FULL_ASSERTION_PATH=shared/rentalPaymentConsent.test.ts > driver rent consent > names weekly rent, weeks and total to the cent");
      console.log("FULL_ASSERTION_EXPECTED_null_got=" + JSON.stringify(err));
    `,
    "M5-collection-rentalTotal": `
      import { validateRequestConsent, buildRequestConsent } from ${JSON.stringify(join(process.cwd(), SHARED))};
      const quote = { rentalTotal: 135, deposit: 150, youngRenterFee: 0 };
      const c = buildRequestConsent(quote, { last4: "4242", brand: "visa" });
      const err = validateRequestConsent(c, quote);
      console.log("FULL_ASSERTION_PATH=shared/rentalPaymentConsent.test.ts > request consent — exact figures to the cent > builds consent naming the quote amounts");
      console.log("FULL_ASSERTION_EXPECTED_null_got=" + JSON.stringify(err));
      const errDep = validateRequestConsent({ ...c, deposit: 149 }, quote);
      console.log("FULL_ASSERTION_PATH2=shared/rentalPaymentConsent.test.ts > request consent — exact figures to the cent > refuses a tampered deposit");
      console.log("FULL_ASSERTION_EXPECTED_match_150_got=" + JSON.stringify(errDep));
      const quoteY = { rentalTotal: 185, deposit: 150, youngRenterFee: 50 };
      const cY = buildRequestConsent(quoteY, { last4: "4242", brand: "visa" });
      const errY = validateRequestConsent({ ...cY, youngRenterFee: 49 }, quoteY);
      console.log("FULL_ASSERTION_PATH3=shared/rentalPaymentConsent.test.ts > request consent — exact figures to the cent > requires the young-renter fee to the cent when present");
      console.log("FULL_ASSERTION_EXPECTED_match_50_got=" + JSON.stringify(errY));
    `,
    "M6-damage-fromCard": `
      import { validateDriverReturnConsent, buildDriverReturnConsent } from ${JSON.stringify(join(process.cwd(), SHARED))};
      const owed = { damageAmount: 75, lateCharge: 0, owedTotal: 75, fromEarnings: 50, fromCard: 25 };
      const c = buildDriverReturnConsent(owed, { last4: "4242", brand: "visa" });
      const err = validateDriverReturnConsent(c, owed);
      console.log("FULL_ASSERTION_PATH=shared/rentalPaymentConsent.test.ts > driver return consent (cure 4) > validates and stores exact return split");
      console.log("FULL_ASSERTION_EXPECTED_null_got=" + JSON.stringify(err));
    `,
  };
  const code = probes[id];
  if (!code) return [];
  const probeFile = join(tmpdir(), `wo11375-probe-${id}.mts`);
  writeFileSync(probeFile, code);
  const r = spawnSync("npx", ["tsx", probeFile], { encoding: "utf8", env: process.env, cwd: process.cwd() });
  const out = `${r.stdout || ""}\n${r.stderr || ""}`;
  try { rmSync(probeFile); } catch { /* ignore */ }
  const lines = out.split("\n").map((l) => l.trimEnd()).filter((l) => l.startsWith("FULL_ASSERTION"));
  if (!lines.length) {
    return [`FULL_ASSERTION_PROBE_FAILED=${JSON.stringify(out.slice(0, 500))}`];
  }
  return lines;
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
  const fullAssertions = probeFullAssertion(m.id);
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
  console.log("mutated FAIL labels (full, no ellipsis):");
  for (const l of fullAssertions) console.log("  " + l);
  for (const l of mut.failLabels) {
    // Skip Chai-truncated AssertionError lines; FULL_ASSERTION above is authoritative.
    if (l.includes("…") || /\.\.\.'/.test(l) || /card \ldots/.test(l)) continue;
    console.log("  " + l);
  }
  console.log(`restored sha256=${restSha} (match baseline=${restSha === baselineSha})`);
  console.log(`restored tests: ${rest.summaryLine} code=${rest.code} passed=${rest.passed} failed=${rest.failed}`);
}

console.log(`\nFINAL sha256(${SHARED})=${sha256(SHARED)} (baseline match=${sha256(SHARED) === baselineSha})`);
