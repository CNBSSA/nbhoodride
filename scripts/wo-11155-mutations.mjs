/**
 * WO #11155 named mutations: reintroduce each CSRF/setup defect, expect the
 * named FAIL title, then restore. Usage: node scripts/wo-11155-mutations.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pagePath = join(root, "server/adminSetupPage.ts");
const setupPath = join(root, "server/adminSetup.ts");
const csrfPath = join(root, "server/csrfProtection.ts");
const origPage = readFileSync(pagePath, "utf8");
const origSetup = readFileSync(setupPath, "utf8");
const origCsrf = readFileSync(csrfPath, "utf8");

const vitest = (files) =>
  spawnSync("npx", ["vitest", "run", ...files], { cwd: root, encoding: "utf8" });

const mutations = [
  {
    name: "page-omits-csrf-header",
    files: ["server/adminSetup.csrf.test.ts"],
    apply: () => {
      writeFileSync(
        pagePath,
        origPage.replace(
          "headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() || '' },",
          "headers: { 'Content-Type': 'application/json' },",
        ),
      );
    },
    expectFailTitle: "page fetch actually sends header matching cookie (executed page script)",
  },
  {
    name: "exempt-setup-endpoint",
    files: ["server/csrfProtection.test.ts"],
    apply: () => {
      writeFileSync(
        csrfPath,
        origCsrf.replace(
          "if (req.path === \"/api/sms/inbound\") return true;\n  return false;",
          "if (req.path === \"/api/sms/inbound\") return true;\n  if (req.path === \"/api/admin/setup-super-admin\") return true;\n  return false;",
        ),
      );
    },
    expectFailTitle: "missing CSRF refused 403 on /api/admin/setup-super-admin",
  },
  {
    name: "existing-super-admin-resets-password",
    files: ["server/adminSetup.csrf.test.ts"],
    apply: () => {
      writeFileSync(
        setupPath,
        origSetup.replace(
          `      res.json({ message: "Super Admin already exists" });
      return;`,
          `      const hashedPassword = await bcrypt.hash(password, hashRounds);
      await storage.updatePassword(existing.id, hashedPassword);
      res.json({ message: "Super Admin already exists" });
      return;`,
        ),
      );
    },
    expectFailTitle: "existing super admin unchanged/no password change",
  },
  {
    name: "creation-balance-not-1000",
    files: ["server/adminSetup.csrf.test.ts"],
    apply: () => {
      writeFileSync(
        setupPath,
        origSetup.replace('virtualCardBalance: "1000.00"', 'virtualCardBalance: "0.00"'),
      );
    },
    expectFailTitle: "correct CSRF+valid fictitious setup token succeeds in disposable seam",
  },
  {
    name: "accept-weak-password",
    files: ["server/adminSetup.csrf.test.ts"],
    apply: () => {
      writeFileSync(
        setupPath,
        origSetup.replace(
          `    const { valid: pwValid, feedback: pwFeedback } = validatePasswordComplexity(password);
    if (!pwValid) {
      res.status(400).json({ message: \`Password must contain: \${pwFeedback.join(", ")}.\` });
      return;
    }`,
          `    const { valid: pwValid, feedback: pwFeedback } = validatePasswordComplexity(password);
    if (false && !pwValid) {
      res.status(400).json({ message: \`Password must contain: \${pwFeedback.join(", ")}.\` });
      return;
    }`,
        ),
      );
    },
    expectFailTitle: "weak password refused",
  },
];

let failedMutations = 0;
for (const m of mutations) {
  m.apply();
  const r = vitest(m.files);
  const out = r.stdout + r.stderr;
  const failed = out.includes("FAIL") || r.status !== 0;
  const hit = out.includes(m.expectFailTitle);
  console.log(`MUTATION ${m.name} exit=${r.status} failed_run=${failed} expected_title_seen=${hit}`);
  console.log(out.split("\n").filter((l) => /FAIL|✓|×|passed|failed|Tests /i.test(l)).join("\n"));
  if (!failed || !hit) failedMutations++;
  writeFileSync(pagePath, origPage);
  writeFileSync(setupPath, origSetup);
  writeFileSync(csrfPath, origCsrf);
}
console.log(`MUTATIONS_DONE failedMutations=${failedMutations}`);
process.exit(failedMutations === 0 ? 0 : 1);
