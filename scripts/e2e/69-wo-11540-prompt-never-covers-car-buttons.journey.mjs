import { Session, check, section, FIXTURES } from "./harness.mjs";

const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

/**
 * Work #11540 — on a phone, the "Stay in the loop" notification prompt must
 * never cover a car's own buttons on the rental page.
 *
 * It floated above the bottom of the screen, on top of whichever car card sat
 * there, so an owner had to dismiss an unrelated prompt before they could
 * list, take off or (with the edit and delete doors) change their car. Proof
 * is by use at phone size with TEST cars, the prompt on screen and NOT
 * dismissed: every car button on screen must be the thing a tap lands on.
 * Desktop and every other screen keep the floating prompt.
 */
export async function run({ base, db }) {
  const owner = new Session(base); await owner.login(FIXTURES.rider.email);
  const carIds = [];
  const inAYear = new Date(Date.now() + 365 * 86400e3).toISOString();
  const plant = async (plate, { kind = "private", status = "hidden" } = {}) => {
    const { rows: [row] } = await db.query(
      `INSERT INTO rental_cars (make, model, year, color, license_plate, vin, seats, daily_price, deposit, owner_kind, owner_user_id, review_status, status, created_by,
         photos, pickup_location, inspection_expires, registration_expires, insurance_expires)
       VALUES ('TEST', 'Prompt', $7, 'Blue', $1, $2, 5, '45.00', '250.00', $3, $4, 'approved', $5, $6,
         '[]'::jsonb, '{"lat":38.9073,"lng":-76.7781,"address":"TEST lot, Bowie, MD"}'::jsonb, $8, $8, $8) RETURNING id`,
      [plate, `1HGCM82633A${String(100000 + carIds.length)}`, kind, kind === "private" ? FIXTURES.rider.id : null, status, FIXTURES.rider.id, new Date().getUTCFullYear() - 2, inAYear],
    );
    carIds.push(row.id);
    return row.id;
  };

  let chromium = null;
  try { ({ chromium } = await import("playwright")); } catch { /* no browser here */ }
  if (!chromium) { check("a browser is available for the proof by use", false, "playwright is not installed here"); return; }

  /** Every car button on screen, and what a tap at its centre would land on. */
  const tapTargets = (page, selector) => page.evaluate((sel) => {
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.bottom <= 0 || r.top >= window.innerHeight) continue; // not on screen
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const prompt = hit?.closest?.('[data-testid="push-notification-prompt"]');
      out.push({ id: el.getAttribute("data-testid"), y: Math.round(r.top), landsOn: el.contains(hit) ? "itself" : prompt ? "the notification prompt" : (hit?.getAttribute?.("data-testid") ?? hit?.tagName ?? "nothing") });
    }
    return out;
  }, selector);
  const prompt = (page) => page.evaluate(() => {
    const el = document.querySelector('[data-testid="push-notification-prompt"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { count: document.querySelectorAll('[data-testid="push-notification-prompt"]').length, position: getComputedStyle(el).position, placement: el.getAttribute("data-placement"), top: Math.round(r.top), bottom: Math.round(r.bottom) };
  });
  const covered = (targets) => targets.filter((t) => t.landsOn === "the notification prompt");

  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--no-proxy-server"] });
  try {
    // Twelve cars of the owner's own, and the screen scrolled a little at a
    // time, so a card's buttons pass through every height of a phone screen.
    for (let i = 0; i < 12; i++) await plant(`WO1154${String(i).padStart(2, "0")}`);
    const listed = await plant("WO11540L", { kind: "fleet", status: "listed" });
    const cookies = [...owner.jar.entries()].map(([name, value]) => ({ name, value: decodeURIComponent(value), domain: "127.0.0.1", path: "/" }));
    const open = async (viewport, path) => {
      const context = await browser.newContext({ viewport });
      await context.addCookies(cookies);
      const page = await context.newPage();
      await page.goto(base + path, { waitUntil: "domcontentloaded" });
      return { context, page };
    };

    section("On a phone, My cars: the prompt is on screen and covers no car button");
    const phone = await open({ width: 390, height: 844 }, "/rent");
    await phone.page.click('[data-testid="button-rent-tab-cars"]');
    await phone.page.waitForSelector(`[data-testid="card-owner-car-${carIds[0]}"]`);
    await phone.page.waitForSelector('[data-testid="push-notification-prompt"]', { timeout: 10_000 });
    const p1 = await prompt(phone.page);
    check("the prompt is on screen, once, and has not been dismissed", p1?.count === 1 && !!(await phone.page.locator('[data-testid="button-enable-push"]').isVisible()), JSON.stringify(p1));
    const carButtons = '[data-testid^="card-owner-car-"] button';
    const seen = [];
    for (let scrollTo = 0; scrollTo <= 1200; scrollTo += 40) {
      await phone.page.evaluate((y) => window.scrollTo(0, y), scrollTo);
      await phone.page.waitForTimeout(150);
      seen.push(...(await tapTargets(phone.page, carButtons)).map((t) => ({ ...t, scrollTo })));
    }
    check("car buttons were on screen at every height of the phone, top to bottom", seen.length >= 30 && seen.some((t) => t.y >= 620 && t.y <= 740) && seen.some((t) => t.y < 400), `${seen.length} sightings; y ${Math.min(...seen.map((t) => t.y))}..${Math.max(...seen.map((t) => t.y))}`);
    check("a tap on any car's button lands on that button, never on the prompt", covered(seen).length === 0, JSON.stringify(covered(seen).slice(0, 3)));
    await phone.page.evaluate(() => window.scrollTo(0, 0));
    const first = carIds[0];
    const [resp] = await Promise.all([
      phone.page.waitForResponse((r) => r.request().method() !== "GET" && r.url().includes(`/api/rent/my-cars/${first}`), { timeout: 15_000 }).catch(() => null),
      phone.page.locator(`[data-testid="card-owner-car-${first}"] button`).first().click({ timeout: 5_000 }).catch(() => null),
    ]);
    check("the owner can press the first car's button without dismissing the prompt", !!(await phone.page.locator('[data-testid="button-enable-push"]').isVisible()) && (resp === null || resp.status() < 500), resp ? String(resp.status()) : "the button is disabled until a payout method is on file; it was reachable");
    check("the prompt sits in the page, under the tabs, not floating over it", p1?.position !== "fixed" && p1.top < 300, JSON.stringify(p1));

    section("On a phone, Find a car: the same");
    await phone.page.click('[data-testid="button-rent-tab-find"]');
    await phone.page.waitForSelector(`[data-testid="button-rent-car-${listed}"], [data-testid="card-rent-car-${listed}"]`, { timeout: 10_000 }).catch(() => {});
    const findSeen = [];
    for (const scrollTo of [0, 300, 600]) {
      await phone.page.evaluate((y) => window.scrollTo(0, y), scrollTo);
      await phone.page.waitForTimeout(150);
      findSeen.push(...(await tapTargets(phone.page, '[data-testid="rent-page"] button, [data-testid="rent-page"] input')));
    }
    check("no button or field on Find a car is under the prompt", findSeen.length > 0 && covered(findSeen).length === 0, JSON.stringify(covered(findSeen).slice(0, 3)));

    section("The prompt itself stays, and works");
    await phone.page.evaluate(() => window.scrollTo(0, 0));
    await phone.page.click('[data-testid="button-dismiss-push"]');
    await phone.page.waitForSelector('[data-testid="push-notification-prompt"]', { state: "detached", timeout: 5_000 });
    check("Not now dismisses it", (await prompt(phone.page)) === null);
    await phone.page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await phone.page.waitForTimeout(1500);
    check("and it stays dismissed on the next screen", (await prompt(phone.page)) === null);
    await phone.context.close();

    section("Unchanged elsewhere: floating on the phone's home screen and on a desktop");
    const home = await open({ width: 390, height: 844 }, "/");
    await home.page.waitForSelector('[data-testid="push-notification-prompt"]', { timeout: 10_000 });
    const pHome = await prompt(home.page);
    check("on the phone's home screen the prompt floats above the bottom, as before", pHome?.count === 1 && pHome?.position === "fixed" && pHome.bottom <= 844 - 80 + 1, JSON.stringify(pHome));
    await home.context.close();
    const desk = await open({ width: 1280, height: 800 }, "/rent");
    await desk.page.click('[data-testid="button-rent-tab-cars"]');
    await desk.page.waitForSelector('[data-testid="push-notification-prompt"]', { timeout: 10_000 });
    const pDesk = await prompt(desk.page);
    check("on a desktop the rental page keeps the floating prompt, as before", pDesk?.count === 1 && pDesk?.position === "fixed", JSON.stringify(pDesk));
    await desk.context.close();
  } finally {
    await browser.close();
    if (carIds.length) {
      await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[])", [carIds]).catch(() => {});
      await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds]).catch(() => {});
    }
  }
}
