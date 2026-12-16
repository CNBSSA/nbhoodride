#!/usr/bin/env node
/**
 * WO #11157 cure 4 — temporary production source mutations outside npm test.
 * Snapshots exact bytes, mutates one wiring at a time, runs ownerCarEditImpact
 * vitest, parses the Tests summary (throws if missing), restores bytes from
 * the snapshot (never git checkout).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const IMPACT_FILE = "server/rental/ownerCarEditImpact.test.ts";

const CASES = [
  {
    id: "doorway",
    rel: "client/src/components/rental/MyCars.tsx",
    apply(src) {
      const needle = 'c.status !== "listed" && setEditingId(c.id)';
      if (!src.includes(needle)) throw new Error(`pre-mutation: missing ${needle}`);
      let out = src.replaceAll(needle, "setEditingId(c.id)");
      const wrap = '{c.status !== "listed" && (';
      if (!out.includes(wrap)) throw new Error("pre-mutation: missing Edit wrap");
      out = out.replace(wrap, "{true && (");
      return out;
    },
    vitestFilter: "MyCars hides Edit",
    expectFailed: 1,
    expectTestTitles: ["MyCars hides Edit and title opener while listed"],
  },
  {
    id: "ownership",
    rel: "server/rental/cars.ts",
    apply(src) {
      const line =
        'if (opts.ownerId && (car.ownerKind !== "private" || car.ownerUserId !== opts.ownerId)) throw new RentalError("Car not found.", 404);';
      if (!src.includes(line)) throw new Error("pre-mutation: missing ownerId scope guard");
      return src.replace(line, 'if (false) throw new RentalError("Car not found.", 404);');
    },
    vitestFilter: "updateCar scopes private owner",
    expectFailed: 1,
    expectTestTitles: ["updateCar scopes private owner with opts.ownerId"],
  },
  {
    id: "pending-review",
    rel: "server/rental/cars.ts",
    apply(src) {
      const line = 'fields.reviewStatus = "pending"; fields.reviewNote = null;';
      if (!src.includes(line)) throw new Error("pre-mutation: missing pending review stamp");
      return src.replace(line, "// wo-11157-guard: pending review stamp removed");
    },
    vitestFilter: "updateCar sets reviewStatus pending",
    expectFailed: 1,
    expectTestTitles: ["updateCar sets reviewStatus pending when owner changes reviewed fields"],
  },
];

function parseTestsSummary(output) {
  const failedPassed = output.match(/Tests\s+(\d+)\s+failed\s*\|\s*(\d+)\s+passed(?:\s*\|\s*(\d+)\s+skipped)?\s*\((\d+)\)/);
  if (failedPassed) {
    return {
      failed: Number(failedPassed[1]),
      passed: Number(failedPassed[2]),
      skipped: Number(failedPassed[3] ?? 0),
      total: Number(failedPassed[4]),
    };
  }
  const failedSkipped = output.match(/Tests\s+(\d+)\s+failed\s*\|\s*(\d+)\s+skipped\s*\((\d+)\)/);
  if (failedSkipped) {
    return {
      failed: Number(failedSkipped[1]),
      passed: 0,
      skipped: Number(failedSkipped[2]),
      total: Number(failedSkipped[3]),
    };
  }
  const allPass = output.match(/Tests\s+(\d+)\s+passed\s*\((\d+)\)/);
  if (allPass) {
    return { failed: 0, passed: Number(allPass[1]), skipped: 0, total: Number(allPass[2]) };
  }
  throw new Error(`unparseable vitest Tests summary;\n--- tail ---\n${output.slice(-2500)}`);
}

function failedVitestTitles(output) {
  const titles = [];
  for (const line of output.split("\n")) {
    const bullet = line.match(/^\s*×\s+(.+?)(?:\s+\d+ms)?\s*$/);
    if (bullet) titles.push(bullet[1].trim());
  }
  return titles;
}

function runVitest(extraArgs = []) {
  const res = spawnSync("npx", ["vitest", "run", IMPACT_FILE, ...extraArgs], {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  return { exit: res.status ?? 1, output };
}

function assertMutationPresent(mutated, marker) {
  if (!mutated.includes(marker)) throw new Error(`post-apply: expected mutation marker ${JSON.stringify(marker)}`);
}

const results = [];

for (const c of CASES) {
  const abs = join(repoRoot, c.rel);
  const before = readFileSync(abs);
  const snap = Buffer.from(before);
  let caseOk = true;
  let detail = {};
  try {
    const mutated = c.apply(before.toString("utf8"));
    assertMutationPresent(mutated, c.id === "doorway" ? "setEditingId(c.id)" : c.id === "ownership" ? "if (false)" : "wo-11157-guard");
    writeFileSync(abs, mutated, "utf8");

    const red = runVitest(["-t", c.vitestFilter]);
    const summary = parseTestsSummary(red.output);
    const titles = failedVitestTitles(red.output);
    detail = { phase: "mutated", exit: red.exit, summary, titles };

    if (summary.failed !== c.expectFailed) {
      caseOk = false;
      detail.error = `expected ${c.expectFailed} failed, got ${summary.failed}`;
    }
    for (const want of c.expectTestTitles) {
      if (!titles.includes(want)) {
        caseOk = false;
        detail.error = `missing failed test title ${JSON.stringify(want)}; got ${JSON.stringify(titles)}`;
      }
    }

    writeFileSync(abs, snap);
    if (!snap.equals(readFileSync(abs))) throw new Error("restore: bytes differ after write");

    const green = runVitest();
    const greenSummary = parseTestsSummary(green.output);
    detail.restored = { exit: green.exit, summary: greenSummary };
    if (greenSummary.failed !== 0) {
      caseOk = false;
      detail.error = `restored run expected 0 failed, got ${greenSummary.failed}`;
    }
  } catch (err) {
    caseOk = false;
    detail.error = String(err?.message ?? err);
    try {
      writeFileSync(abs, snap);
    } catch {
      // surfaced below
    }
  }
  results.push({ id: c.id, rel: c.rel, ok: caseOk, ...detail });
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ repoRoot, results }, null, 2));
process.exit(failed.length ? 1 : 0);