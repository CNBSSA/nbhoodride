/**
 * Every-button audit: "all features, menus and buttons work without issues".
 *
 * Signs in as a rider, a driver and an admin (and once signed out), opens
 * every screen, presses every button that is safe to press — and every
 * button that appears inside whatever that opened — and fails if any press
 * produces a crash (error boundary), an uncaught JavaScript error, a blank
 * screen, a red error toast, or a 5xx from the server.
 *
 * It does not check that a button did the right thing; the journeys do that
 * for the flows that move money. It checks that nothing is dead.
 *
 * Coverage rule: every `data-testid="button-…"` in client/src must be
 * pressed by this audit or listed in button-audit-baseline.json with a
 * reason. A new button that the audit cannot reach fails the run, so no
 * button ships untested.
 *
 * Run locally: npm run test:buttons   (needs a built app + Postgres, like the journeys)
 */
import { chromium } from "playwright";
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connectDb, seedFixtures, startServer, stopServer, FIXTURES, PASSWORD, check, section, summary, E2E_INVITE_TOKEN, E2E_APPROVAL_TOKEN, E2E_DELIVERED_TOKEN } from "./harness.mjs";

const VIEWPORT = { width: 390, height: 844 };
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const SETTLE_MS = 450;
const ROOT = new URL("../../", import.meta.url).pathname;
const BASELINE_PATH = join(ROOT, "scripts/e2e/button-audit-baseline.json");

/**
 * Never pressed: leaves the account, calls for help, destroys data, reloads
 * the page, or (as admin) changes another person's standing — the audit once
 * suspended the fixture driver from the admin screen and the next journey
 * could not go online.
 */
// engine-cut-off: stops a real car once a tracker is connected — never from a test.
const NEVER = /logout|sign-?out|delete|remove-account|sos|emergency|panic|911|error-reload|call-|dial|share-native|open-maps|navigate-external|install-app|suspend|unsuspend|ban|reject|revoke|deactivate|disable|refund|payout|reset-password|force-|tip-send|engine-cut-off/i;

/** What a rider can tap. Order matters: testid keys are stable, text keys are the fallback. */
const CLICKABLE = [
  '[data-testid^="button-"]', '[data-testid^="tab-"]', '[data-testid^="nav-"]', '[data-testid^="link-"]',
  '[data-testid^="toggle-"]', '[data-testid^="switch-"]', '[data-testid^="chip-"]', '[data-testid^="card-"][role="button"]',
  'button', '[role="button"]', '[role="tab"]', '[role="menuitem"]', 'a[href^="/"]',
].join(", ");

const SCREENS = [
  { role: "visitor", path: "/" }, { role: "visitor", path: "/login" }, { role: "visitor", path: "/signup" },
  // The business door (2026-09-16): signed-out portal shows the business
  // sign-in, and the invitation link opens the join page.
  // Sign up as a driver applicant (the driver funnel): the same form, "I want to drive" ticked.
  { role: "visitor", path: "/signup?drive=1" },
  { role: "visitor", path: "/org/login" }, { role: "visitor", path: "/org" }, { role: "visitor", path: `/org/join/${E2E_INVITE_TOKEN}` },
  // A link that is the right shape but matches nothing: the "invitation not found" state and its way to the sign-in.
  { role: "visitor", path: `/org/join/${"0".repeat(48)}` },
  // A delivery waiting for the recipient's approval (2026-09-17): the page from the text.
  { role: "visitor", path: `/approve/${E2E_APPROVAL_TOKEN}` },
  // The receiver's "delivered" page (2026-09-17).
  { role: "visitor", path: `/delivered/${E2E_DELIVERED_TOKEN}` },
  { role: "visitor", path: "/forgot-password" }, { role: "visitor", path: "/terms" }, { role: "visitor", path: "/privacy" },
  // The link a rider is emailed to reset their password (2026-09-29): the page must read the token from it.
  { role: "visitor", path: "/reset-password?token=e2e-not-a-real-token" }, { role: "visitor", path: "/reset-password" },
  // Car rental is public to view (WO #11107/#11153): a signed-out visitor sees
  // listed cars on /rent and is prompted to sign in to book or list (button-rent-sign-in,
  // -sign-up); /admin signed-out shows the operator sign-in prompt (button-admin-sign-in),
  // not a 404 or a crash.
  { role: "visitor", path: "/rent" }, { role: "visitor", path: "/admin" },
  { role: "rider", path: "/" }, { role: "rider", path: "/rent" }, { role: "rider", path: "/ratings" }, { role: "rider", path: "/payments" }, { role: "rider", path: "/card-setup" },
  { role: "driver", path: "/" }, { role: "driver", path: "/driver/insights" },
  { role: "admin", path: "/admin" }, { role: "admin", path: "/" },
  { role: "requester", path: "/org" },
  // The same clerk's BUSINESS account: the only place the parcel door exists.
  { role: "requester", path: "/org?org=e2e-biz" },
  // The fleet desk (Fleet Management Accounts Plan): the same portal, opened on a fleet.
  { role: "requester", path: "/org?org=e2e-fleet" }, { role: "rider", path: "/fleet/apply" },
  // Opening a business account (self-serve applications): signed out and signed in.
  { role: "visitor", path: "/org/apply" }, { role: "visitor", path: "/fleet/apply" }, { role: "rider", path: "/org/apply" },
  // An admin who is in no organization sees the portal's empty state — the only
  // place the way back to Admin → Organizations is offered. Nobody else can see it.
  { role: "admin", path: "/org" },
];

/** The name of the extra pass below, so BUTTON_AUDIT_ONLY can run it on its own. */
const UNAUTHORISED_PREFS = "unauthorised-preferences";
/** The name of the admin fleet-car edit pass, so BUTTON_AUDIT_ONLY can run it alone. */
const FLEET_CAR_EDIT = "admin-fleet-car-edit";

/** BUTTON_AUDIT_ONLY="rider /" runs one screen (or "unauthorised-preferences"); BUTTON_AUDIT_VERBOSE=1 prints every press. */
const ONLY = process.env.BUTTON_AUDIT_ONLY || "";
const VERBOSE = process.env.BUTTON_AUDIT_VERBOSE === "1";
const ROLE_USER = { rider: FIXTURES.rider.email, driver: FIXTURES.driver.email, admin: FIXTURES.admin.email, requester: FIXTURES.rider.email };

// ── source inventory: every static button testid, and every templated prefix ──
function sourceFiles(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(tsx|ts)$/.test(f)) out.push(p);
  }
  return out;
}
const src = sourceFiles(join(ROOT, "client/src")).map((p) => readFileSync(p, "utf8")).join("\n");
const staticIds = new Set([...src.matchAll(/data-testid=\{?"(button-[^"]+)"/g)].map((m) => m[1]));
const templatePrefixes = new Set([...src.matchAll(/data-testid=\{`(button-[^`$]+)\$\{/g)].map((m) => m[1]));

// ── browser plumbing ──
async function loginAs(page, base, email) {
  await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
  const status = await page.evaluate(async ({ email, password }) => {
    await fetch("/api/csrf", { credentials: "include" });
    const t = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
    return (await fetch("/api/auth/email-login", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(t) }, body: JSON.stringify({ email, password }), credentials: "include" })).status;
  }, { email, password: PASSWORD });
  if (status !== 200) throw new Error(`login as ${email} failed: ${status}`);
}

/** Everything tappable and visible right now, keyed so the same control has the same key every time. */
async function visibleClickables(page) {
  return page.evaluate((selector) => {
    const seen = new Map();
    const els = Array.from(document.querySelectorAll(selector));
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width < 4 || r.height < 4 || style.visibility === "hidden" || style.display === "none" || style.pointerEvents === "none") continue;
      if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
      const testid = el.getAttribute("data-testid");
      const text = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
      const href = el.getAttribute("href");
      const key = testid ? `testid:${testid}` : href ? `href:${href}` : text ? `text:${el.tagName.toLowerCase()}:${text}` : null;
      if (!key || seen.has(key)) continue;
      seen.set(key, { key, testid, text, tag: el.tagName.toLowerCase(), inDialog: !!el.closest('[role="dialog"], [data-state="open"][data-side], [data-vaul-drawer]') });
    }
    return Array.from(seen.values());
  }, CLICKABLE);
}

/** "notification-item-<uuid>" and "button-confirm-scheduled-<uuid>" are one button each, not fifty. */
function family(item) {
  const id = item.testid || item.key;
  return id.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "*").replace(/-\d+$/, "-*");
}
function oneOfEach(items) {
  const seen = new Set();
  return items.filter((it) => { const f = family(it); if (seen.has(f)) return false; seen.add(f); return true; });
}

function locatorFor(page, key) {
  if (key.startsWith("testid:")) return page.locator(`[data-testid="${key.slice(7)}"]`).first();
  if (key.startsWith("href:")) return page.locator(`a[href="${key.slice(5)}"]`).first();
  const [, tag, text] = key.split(":");
  return page.locator(tag, { hasText: text }).first();
}

/** Signals collected between two points in time. */
function watch(page) {
  const s = { pageErrors: [], consoleErrors: [], serverErrors: [] };
  const onPageError = (e) => s.pageErrors.push(String(e?.message ?? e).slice(0, 200));
  const onConsole = (m) => { if (m.type() === "error") { const t = m.text(); if (!/favicon|manifest|sw\.js|service worker|401|403|404|Failed to load resource/i.test(t)) s.consoleErrors.push(t.slice(0, 200)); } };
  // 503 is the server saying "a dependency is down" in plain words (Stripe is
  // unreachable wherever this audit runs); that is an outage answer, not a
  // dead button. 500/502/504 are.
  const onResponse = (r) => { if (r.status() >= 500 && r.status() !== 503 && r.url().includes("/api/")) s.serverErrors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); };
  page.on("pageerror", onPageError); page.on("console", onConsole); page.on("response", onResponse);
  s.stop = () => { page.off("pageerror", onPageError); page.off("console", onConsole); page.off("response", onResponse); };
  return s;
}

async function screenVerdict(page, s) {
  const dom = await page.evaluate(() => ({
    crashed: !!document.querySelector('[data-testid="button-error-reload"]'),
    blank: (document.body?.innerText ?? "").replace(/\s+/g, "").length < 20,
    redToast: Array.from(document.querySelectorAll('[role="status"].destructive, [role="status"][class*="destructive"], li[class*="destructive"][role="status"]'))
      .map((t) => t.textContent.replace(/\s+/g, " ").trim().slice(0, 120)).filter(Boolean),
  })).catch(() => ({ crashed: false, blank: true, redToast: [] }));
  const problems = [];
  if (dom.crashed) problems.push("error screen");
  if (dom.blank) problems.push("blank screen");
  for (const t of dom.redToast) problems.push(`red toast: ${t}`);
  for (const e of s.pageErrors) problems.push(`uncaught: ${e}`);
  for (const e of s.serverErrors) problems.push(`server ${e}`);
  for (const e of s.consoleErrors) if (/React|Uncaught|TypeError|ReferenceError|Cannot read|is not a function/.test(e)) problems.push(`console: ${e}`);
  return problems;
}

async function settle(page) { await page.waitForTimeout(SETTLE_MS); }

async function restore(page, base, screen, opts) {
  // Close whatever opened, then make sure we are back on the screen.
  for (let i = 0; i < 2; i++) { await page.keyboard.press("Escape").catch(() => {}); }
  // A drawer takes ~300 ms to slide away; its overlay would fail the next hit-test.
  await page.waitForTimeout(450);
  const here = new URL(page.url()).pathname;
  const dialogOpen = await page.locator('[role="dialog"]').first().isVisible().catch(() => false);
  if (here !== screen.path || dialogOpen) {
    await page.goto(base + screen.path, { waitUntil: "domcontentloaded" }).catch(() => {});
    await afterLoad(page, opts);
  }
}

async function dismissGreetings(page) {
  for (const sel of ['[data-testid="welcome-dismiss"]', '[data-testid="button-dismiss-push"]', '[data-testid="button-close-push-prompt"]', '[data-testid="button-ios-hint-done"]', '[data-testid="button-close-ios-hint"]', '[data-testid="install-gate-dev-skip"]']) {
    try { await page.locator(sel).first().click({ timeout: 300 }); } catch {}
  }
}

async function afterLoad(page, opts) {
  // The app is client-rendered: wait until something is on screen (up to 10s), then a beat for data.
  await page.waitForFunction(() => (document.body?.innerText ?? "").replace(/\s+/g, "").length > 20, null, { timeout: 10_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {});
  await page.waitForTimeout(300);
  // Sheets that greet a returning user sit over the navigation; put them away
  // first (they are pressed on their own when the audit meets them).
  await dismissGreetings(page);
  if (opts?.tab) { try { await page.locator(`[data-testid="${opts.tab}"]`).first().click({ timeout: 800 }); await page.waitForTimeout(300); } catch {} }
}

const pressed = new Set();
const skipped = new Map();
const covered = new Set();
let pressCount = 0;

async function pressOne(page, base, screen, opts, target, path) {
  const label = [...path, target.text || target.key].join(" → ");
  const testid = target.testid;
  if (testid && NEVER.test(testid)) { skipped.set(testid, "never pressed (leaves the app, calls for help, charges a card, or destroys data)"); return null; }
  if (!testid && NEVER.test(target.text)) { skipped.set(target.key, "never pressed"); return null; }
  const loc = locatorFor(page, target.key);
  if (!(await loc.isVisible().catch(() => false))) return null;
  const hit = await loc.evaluate((el) => {
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!at && (el.contains(at) || at.contains(el));
  }).catch(() => false);
  if (!hit) {
    // A greeting sheet (push prompt, install hint) can arrive after the screen
    // settled and sit over the navigation; put it away and look once more.
    await dismissGreetings(page);
    const again = await loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!at && (el.contains(at) || at.contains(el));
    }).catch(() => false);
    if (!again) { covered.add(label); return "covered"; }
  }
  const s = watch(page);
  try {
    await loc.click({ timeout: 4000 });
  } catch (e) {
    s.stop();
    // Covered by another layer (a sheet over the map's zoom control, the
    // navigation under a full-screen chat): not a dead button, just not
    // pressable from here. Counted, reported, never failed.
    covered.add(`${label}`);
    return "covered";
  }
  await settle(page);
  const problems = await screenVerdict(page, s);
  s.stop();
  pressCount += 1;
  if (VERBOSE) console.log(`    · ${label}${problems.length ? ` ⚠ ${problems.join("; ")}` : ""}`);
  if (testid) pressed.add(testid);
  return { label, problems };
}

const contexts = new Map();
/** One signed-in context per role, shared by its screens: three logins per run, not one per screen. */
async function contextFor(browser, base, role) {
  if (contexts.has(role)) return contexts.get(role);
  const context = await browser.newContext({ viewport: VIEWPORT, isMobile: true, hasTouch: true });
  if (role === "driver") await context.addInitScript(() => localStorage.setItem("pgride:lastMode", "driver"));
  const page = await context.newPage();
  if (role !== "visitor") await loginAs(page, base, ROLE_USER[role]);
  contexts.set(role, { context, page });
  return contexts.get(role);
}

/**
 * A screen whose answer never came still has to be a screen.
 *
 * A rider tapping Profile met the error screen on 2026-09-20: the app-wide
 * language provider asks for ride preferences and takes `null` for an answer
 * when the request is not authorised, Profile reads the same cache entry, and
 * a default written as `const { data = {...} }` does not apply to `null`. The
 * crash is invisible to the rest of this audit because its sessions are alive.
 * So: answer that one request with a 401, open the rider's Profile, and
 * require a screen.
 */
async function auditUnauthorisedPreferences(browser, base) {
  const context = await browser.newContext({ viewport: VIEWPORT, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const name = "rider / (preferences unauthorised)";
  try {
    await loginAs(page, base, ROLE_USER.rider);
    await page.route("**/api/user/ride-preferences", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ message: "Unauthorized" }) })
        : route.continue());
    const w = watch(page);
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await afterLoad(page, {});
    const tab = page.locator('[data-testid="tab-profile"]').first();
    const reachable = await tab.isVisible().catch(() => false);
    if (reachable) { await tab.click({ timeout: 5000 }).catch(() => {}); await settle(page); }
    const problems = await screenVerdict(page, w);
    w.stop();
    check(`${name}: Profile still draws, with a new rider's preferences`, reachable && problems.length === 0,
      reachable ? problems.join("; ") : "the Profile tab was not on the screen");
  } catch (e) {
    check(`${name}: audit ran`, false, String(e?.message ?? e).split("\n")[0]);
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * The admin Car-rental tab is journey-covered (its buttons are baselined), so
 * the every-screen loop never opens it. The fleet-car EDIT form (WO
 * #11151/#11154) must still be pressed by real seeded use — and editing a car
 * must never wipe its pick-up or unlist it (Bugbot). This pass opens the tab,
 * drives the edit of the seeded listed fleet car, presses all four edit
 * buttons, and checks a price-only save keeps the car listed with its pick-up.
 */
async function auditFleetCarEdit(browser, base) {
  const id = "e2e-rental-car";
  const context = await browser.newContext({ viewport: VIEWPORT, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const name = "admin / (fleet-car edit)";
  const press = async (testid) => { await page.locator(`[data-testid="${testid}"]`).first().click({ timeout: 5000 }); pressed.add(testid); };
  const openForm = async () => {
    await press(`button-edit-fleet-car-${id}`);
    await page.locator(`[data-testid="form-edit-fleet-car-${id}"]`).waitFor({ state: "visible", timeout: 5000 });
  };
  try {
    await loginAs(page, base, ROLE_USER.admin);
    const w = watch(page);
    await page.goto(base + "/admin", { waitUntil: "domcontentloaded" });
    await afterLoad(page, {});
    // Mobile viewport: the mobile top-bar nav is the visible one (the desktop
    // aside is display:none here).
    await page.locator('[data-testid="nav-mobile-rentals"]').first().click({ timeout: 5000 });
    await page.locator(`[data-testid="button-edit-fleet-car-${id}"]`).waitFor({ state: "visible", timeout: 8000 });

    // The cure check: open, change only the daily price, save — the car stays
    // listed with its pick-up intact.
    await openForm();
    const price = page.locator(`[data-testid="input-edit-fleet-dailyPrice-${id}"]`).first();
    await price.waitFor({ state: "visible", timeout: 5000 });
    await price.fill("52");
    await press(`button-save-edit-fleet-car-${id}`);
    await page.waitForTimeout(800);

    const car = await page.request.get(base + "/api/admin/rental/cars")
      .then((r) => r.json()).then((rows) => (Array.isArray(rows) ? rows.find((c) => c.id === id) : null)).catch(() => null);
    const listed = car?.status === "listed";
    const pickupKept = !!car?.pickupLocation && String(car.pickupLocation.address || "").includes("PG Ride lot");
    const priceSaved = String(car?.dailyPrice ?? "").startsWith("52");
    check(`${name}: a price-only edit keeps the car listed with its pick-up (no unlist)`, listed && pickupKept && priceSaved,
      `status=${car?.status} pickup=${JSON.stringify(car?.pickupLocation)} dailyPrice=${car?.dailyPrice}`);

    // Cancel, then the photo picker — the two remaining edit buttons.
    await openForm();
    await press(`button-cancel-edit-fleet-car-${id}`);
    await openForm();
    await press(`button-edit-fleet-photos-${id}`);
    for (let i = 0; i < 2; i++) await page.keyboard.press("Escape").catch(() => {});

    const problems = await screenVerdict(page, w);
    w.stop();
    check(`${name}: the four edit buttons press and the screen stays clean`, problems.length === 0, problems.join("; "));
  } catch (e) {
    check(`${name}: audit ran`, false, String(e?.message ?? e).split("\n")[0]);
  } finally {
    await context.close().catch(() => {});
  }
}

async function auditScreen(browser, base, screen) {
  const { page } = await contextFor(browser, base, screen.role);
  const opts = {};
  const load = watch(page);
  await page.goto(base + screen.path, { waitUntil: "domcontentloaded" });
  await afterLoad(page, opts);
  const loadProblems = await screenVerdict(page, load);
  load.stop();
  const name = `${screen.role} ${screen.path}`;
  const results = [[`${name}: screen loads clean`, loadProblems.length === 0, loadProblems.join("; ")]];
  // A screen that quietly redirects elsewhere used to pass: the audit then
  // pressed the buttons of wherever it landed and reported that screen as
  // fine. A signed-out visit to the portal bounced to /login?expired=1 for a
  // whole slice before anyone noticed (2026-09-16). Stay where you were opened.
  const wanted = new URL(base + screen.path).pathname;
  const landed = new URL(page.url()).pathname;
  results.push([`${name}: stays on its own screen`, landed === wanted, landed === wanted ? "" : `landed on ${landed}${new URL(page.url()).search}`]);

  const broken = [];
  const baseline = oneOfEach(await visibleClickables(page));
  if (VERBOSE) console.log(`  ${name}: ${baseline.length} on screen: ${baseline.map((b) => b.testid || b.text || b.key).join(" | ")}`);
  const baseKeys = new Set(baseline.map((b) => b.key));
  let pressedHere = 0;
  for (const target of baseline) {
    // A base press can change the whole screen (a mode switch, a tab). If
    // the next target is no longer there, reload the screen and look again.
    if (!(await locatorFor(page, target.key).isVisible().catch(() => false))) {
      await page.goto(base + screen.path, { waitUntil: "domcontentloaded" }).catch(() => {});
      await afterLoad(page, opts);
      // A screen drawn from several queries (the fleet desk: its cars,
      // drivers and money) may still be filling in when afterLoad returns;
      // give the button it came for a moment to appear before passing it by,
      // or a slow query decides which button goes unpressed on the day.
      await locatorFor(page, target.key).waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
    }
    let r = await pressOne(page, base, screen, opts, target, []);
    if (r === "covered") {
      // Something is still drawn over the screen (a sheet that ignores
      // Escape). Reload the screen and try this one once more.
      await page.goto(base + screen.path, { waitUntil: "domcontentloaded" }).catch(() => {});
      await afterLoad(page, opts);
      covered.delete([target.text || target.key].join(" → "));
      r = await pressOne(page, base, screen, opts, target, []);
    }
    if (!r || r === "covered") continue;
    pressedHere += 1;
    if (r.problems.length) broken.push(r);
    // Depth 2: anything that appeared because of this press. A sheet takes a
    // moment to fill, so give it one before looking. A press that navigated to
    // another screen reveals that screen's buttons, which belong to its own
    // audit, not to this one.
    if (new URL(page.url()).pathname !== screen.path) { await restore(page, base, screen, opts); continue; }
    if (await page.locator('[role="dialog"]').first().isVisible().catch(() => false)) await page.waitForTimeout(500);
    const now = await visibleClickables(page);
    // Named buttons first: they are the ones the coverage rule tracks, and a
    // sheet's day chips or list rows would otherwise crowd them out of the cap.
    const children = oneOfEach(now.filter((c) => !baseKeys.has(c.key))).sort((a, b) => (b.testid ? 1 : 0) - (a.testid ? 1 : 0));
    if (VERBOSE && children.length) console.log(`      opened ${children.length}: ${children.slice(0, 30).map((c) => c.testid || c.text || c.key).join(" | ")}`);
    let open = true;
    for (const child of children.slice(0, 30)) {
      // Most presses inside a sheet leave it open (a chip, a toggle, a tab);
      // only reopen it when the last press closed it or navigated away.
      const stillHere = open && new URL(page.url()).pathname === screen.path && (await locatorFor(page, child.key).isVisible().catch(() => false));
      if (!stillHere) {
        await restore(page, base, screen, opts);
        const again = await pressOne(page, base, screen, opts, target, []);
        if (!again || again === "covered") break;
      }
      const rc = await pressOne(page, base, screen, opts, child, [target.text || target.key]);
      open = !!rc && rc !== "covered";
      if (!rc || rc === "covered") continue;
      pressedHere += 1;
      if (rc.problems.length) broken.push(rc);
    }
    await restore(page, base, screen, opts);
  }
  results.push([`${name}: ${pressedHere} presses, every button answered`, broken.length === 0, broken.map((b) => `${b.label}: ${b.problems.join("; ")}`).join(" | ")]);
  section(name);
  for (const [label, ok, detail] of results) check(label, ok, detail);
  return pressedHere;
}

// ── main ──
const db = await connectDb();
await seedFixtures(db);
// The rider home changes with history: "Book again" needs a destination the
// rider has gone to more than once, the receipt and report buttons need
// completed rides, and the driver's upcoming card needs a scheduled ride the
// driver has claimed. Seed a small standard past so the audit sees the same
// screens on a fresh CI database as on a used one.
{
  const { rows } = await db.query("SELECT 1 FROM rides WHERE rider_id=$1 AND status='completed' LIMIT 1", [FIXTURES.rider.id]);
  if (rows.length === 0) {
    const pickup = JSON.stringify({ lat: 38.9073, lng: -76.7781, address: "Bowie, MD" });
    const dest = JSON.stringify({ lat: 38.7823, lng: -77.0166, address: "National Harbor, MD" });
    for (const daysAgo of [2, 5, 9]) {
      await db.query(
        `INSERT INTO rides (rider_id, driver_id, status, pickup_location, destination_location, estimated_fare, actual_fare, payment_method, created_at, completed_at)
         VALUES ($1, $2, 'completed', $3, $4, 23.21, 23.21, 'card', NOW() - ($5 || ' days')::interval, NOW() - ($5 || ' days')::interval + interval '25 minutes')`,
        [FIXTURES.rider.id, FIXTURES.driver.id, pickup, dest, String(daysAgo)]);
    }
    await db.query(
      `INSERT INTO rides (rider_id, driver_id, status, pickup_location, destination_location, estimated_fare, payment_method, scheduled_at)
       VALUES ($1, $2, 'pending', $3, $4, 23.21, 'card', NOW() + interval '3 hours')`,
      [FIXTURES.rider.id, FIXTURES.driver.id, pickup, dest]);
  }
}
// Production build over plain http: Chromium keeps Secure cookies on loopback but
// the flag is what the layout audit relies on too; the marketplace is on so the
// driver's claim board is a screen, not an empty state.
const server = await startServer({ DRIVER_MARKETPLACE_ENABLED: "true", E2E_INSECURE_COOKIES: "1", GENERAL_RATE_LIMIT_MAX: "1000000" });
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--no-proxy-server"] });
let total = 0;
const PARALLEL = Number(process.env.BUTTON_AUDIT_PARALLEL || 1);
try {
  // Each screen has its own browser context and its own signed-in session, so
  // screens can run side by side; results are printed as each one finishes.
  const queue = SCREENS.filter((sc) => !ONLY || `${sc.role} ${sc.path}` === ONLY);
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (queue.length) {
      const screen = queue.shift();
      try { total += await auditScreen(browser, server.base, screen); }
      catch (e) { check(`${screen.role} ${screen.path}: audit ran`, false, String(e?.message ?? e).split("\n")[0]); }
    }
  }));
  if (!ONLY || ONLY === UNAUTHORISED_PREFS) await auditUnauthorisedPreferences(browser, server.base);
  if (!ONLY || ONLY === FLEET_CAR_EDIT) await auditFleetCarEdit(browser, server.base);
} finally {
  for (const { context } of contexts.values()) await context.close().catch(() => {});
  await browser.close();
  stopServer(server);
  await db.end();
}

section("Coverage");
const wasPressed = (id) => pressed.has(id);
const templateCovered = (prefix) => [...pressed].some((p) => p.startsWith(prefix));
const unpressedStatic = [...staticIds].filter((id) => !wasPressed(id) && !NEVER.test(id)).sort();
const unpressedTemplates = [...templatePrefixes].filter((p) => !templateCovered(p) && !NEVER.test(p)).sort();
const neverPressed = [...staticIds].filter((id) => NEVER.test(id)).length;
const inventory = [...[...staticIds], ...[...templatePrefixes].map((p) => `${p}*`)].sort();
const baselineFile = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")) : null;
console.log(`  buttons in source: ${staticIds.size} static + ${templatePrefixes.size} templated · pressed ${pressed.size} distinct testids in ${pressCount} presses across ${SCREENS.length} screens · ${neverPressed} never pressed by rule`);
if (ONLY) {
  console.log("  (single-screen run: coverage not judged)");
} else if (!baselineFile) {
  writeFileSync(BASELINE_PATH, JSON.stringify({
    note: "Every button the audit knew about when this file was written (known), and the ones it could not reach from a clean screen (unreachable, each a debt: reach it or remove it). A button in source that is in neither list is new and fails the audit until it is pressed or listed here with a reason.",
    known: inventory,
    unreachable: Object.fromEntries([...unpressedStatic, ...unpressedTemplates.map((p) => `${p}*`)].map((id) => [id, "not reachable from the audited screens yet"])),
  }, null, 2) + "\n");
  check("baseline written (first run) — commit scripts/e2e/button-audit-baseline.json", true, `${unpressedStatic.length + unpressedTemplates.length} listed`);
} else {
  // The rule is about NEW buttons: a testid the baseline has never seen must be
  // pressed or listed. A known button that was reached on other runs but not
  // this one (a sheet that took a beat longer to fill) is reported, not failed —
  // otherwise timing decides whether a promotion is red.
  const known = new Set([...(baselineFile.known ?? []), ...Object.keys(baselineFile.unreachable ?? {})]);
  const unpressedAll = [...unpressedStatic, ...unpressedTemplates.map((p) => `${p}*`)];
  const newUnreached = unpressedAll.filter((id) => !known.has(id));
  const knownMissed = unpressedAll.filter((id) => known.has(id) && !(id in (baselineFile.unreachable ?? {})));
  check(`every new button in source is pressed by the audit or listed in the baseline`, newUnreached.length === 0, newUnreached.length ? `new buttons the audit cannot reach: ${newUnreached.join(", ")} — give them a path in button-audit.mjs or list them in button-audit-baseline.json with a reason` : "");
  if (knownMissed.length) console.log(`  ⚠ reachable on other runs, not pressed this run: ${knownMissed.join(", ")}`);
  const nowReachable = Object.keys(baselineFile.unreachable ?? {}).filter((id) => id.endsWith("*") ? templateCovered(id.slice(0, -1)) : wasPressed(id));
  if (nowReachable.length) console.log(`  ✨ now reachable, remove from baseline: ${nowReachable.join(", ")}`);
  const unknownInSource = inventory.filter((id) => !known.has(id));
  if (unknownInSource.length && newUnreached.length === 0) console.log(`  new buttons pressed this run, add to baseline.known when convenient: ${unknownInSource.join(", ")}`);
}
process.exit(summary() === 0 ? 0 : 1);
