import { Session, check, section, serverLog, FIXTURES } from "./harness.mjs";

const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

/**
 * Work #11392 — an owner can delete their own car, and only their own.
 *
 * Before this an owner who sent a car with a mistake could only send it
 * again, which made a duplicate. (Editing is Work #11157, journey 63.)
 * Deleting is for a car with no history: off the list and never asked for.
 * Fictitious cars only, planted for the harness rider as owner; the one
 * rental is planted too, so no card is charged.
 */
export async function run({ base, db, server }) {
  const owner = new Session(base); await owner.login(FIXTURES.rider.email);
  const stranger = new Session(base); await stranger.login(FIXTURES.driver.email);
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const carIds = [];
  const plant = async (plate, { kind = "private", status = "hidden", review = "pending" } = {}) => {
    const { rows: [row] } = await db.query(
      `INSERT INTO rental_cars (make, model, year, color, license_plate, daily_price, owner_kind, owner_user_id, review_status, status, created_by)
       VALUES ('TEST', 'Withdraw', 2022, 'Blue', $1, '45.00', $2, $3, $4, $5, $6) RETURNING id`,
      [plate, kind, kind === "private" ? FIXTURES.rider.id : null, review, status, FIXTURES.rider.id],
    );
    carIds.push(row.id);
    return row.id;
  };
  const exists = async (id) => (await db.query("SELECT 1 FROM rental_cars WHERE id=$1", [id])).rowCount === 1;
  const mine = async () => (await owner.req("GET", "/api/rent/my-cars")).json?.cars ?? [];
  const logShows = async (re) => {
    for (let i = 0; i < 25; i++) { if (re.test(serverLog(server))) return true; await new Promise((r) => setTimeout(r, 200)); }
    return false;
  };

  try {
    section("Only the owner deletes their car");
    const mistake = await plant("WO11392A");
    check("the car is in the owner's My cars", (await mine()).some((c) => c.id === mistake));
    const signedOut = await new Session(base).req("DELETE", `/api/rent/my-cars/${mistake}`);
    check("a signed-out delete is refused", signedOut.status === 401 || signedOut.status === 403, `${signedOut.status}`);
    const byStranger = await stranger.req("DELETE", `/api/rent/my-cars/${mistake}`);
    check("another signed-in person is told there is no such car", byStranger.status === 404 && byStranger.json?.message === "Car not found.", `${byStranger.status} ${byStranger.json?.message}`);
    const byAdminHere = await admin.req("DELETE", `/api/rent/my-cars/${mistake}`);
    check("an admin is not the owner either: this door is the owner's alone", byAdminHere.status === 404, `${byAdminHere.status}`);
    check("the car is still there after all three", await exists(mistake));

    section("The owner deletes a car sent by mistake");
    const gone = await owner.req("DELETE", `/api/rent/my-cars/${mistake}`);
    check("the owner's delete succeeds", gone.status === 200 && gone.json?.deleted === true, `${gone.status} ${JSON.stringify(gone.json)}`);
    check("the car's row is gone", !(await exists(mistake)));
    check("it is gone from My cars", !(await mine()).some((c) => c.id === mistake));
    const queue = await admin.req("GET", "/api/admin/rental/cars");
    check("and from PG Ride's review list", queue.status === 200 && !(queue.json ?? []).some((c) => c.id === mistake));
    check("ops are told it left the queue", await logShows(/A private car was deleted by its owner[\s\S]{0,200}WO11392A/));
    const again = await owner.req("DELETE", `/api/rent/my-cars/${mistake}`);
    check("deleting it twice says it is not found", again.status === 404, `${again.status}`);

    section("A listed car is taken off the list first");
    const live = await plant("WO11392B", { status: "listed", review: "approved" });
    const keptListed = await owner.req("DELETE", `/api/rent/my-cars/${live}`);
    check("a listed car is refused with what to do", keptListed.status === 409 && keptListed.json?.message === "Take the car off the list before you delete it.", `${keptListed.status} ${keptListed.json?.message}`);
    check("and it is still there", await exists(live));

    section("A car with a rental on record keeps its record");
    const rented = await plant("WO11392C", { review: "approved" });
    await db.query(
      `INSERT INTO rental_bookings (car_id, renter_id, starts_at, ends_at, days, daily_price, rental_total, deposit, status, licence_number, licence_image_url)
       VALUES ($1, $2, now() - interval '20 days', now() - interval '19 days', 1, '45.00', '45.00', '250.00', 'cancelled', 'WO11392', '/api/objects/db-upload/00000000-0000-4000-8000-000000011392')`,
      [rented, FIXTURES.driver.id],
    );
    const keptRented = await owner.req("DELETE", `/api/rent/my-cars/${rented}`);
    check("a car with one rental, even a cancelled one, is refused with the count", keptRented.status === 409 && /^This car has 1 rental on record/.test(keptRented.json?.message ?? ""), `${keptRented.status} ${keptRented.json?.message}`);
    check("and it is still there, with its rental", await exists(rented) && (await db.query("SELECT 1 FROM rental_bookings WHERE car_id=$1", [rented])).rowCount === 1);

    section("A PG Ride car is never deleted through the owner's door");
    const fleet = await plant("WO11392F", { kind: "fleet" });
    const keptFleet = await owner.req("DELETE", `/api/rent/my-cars/${fleet}`);
    check("a PG Ride car reads as not found here", keptFleet.status === 404, `${keptFleet.status}`);
    check("and it is still there", await exists(fleet));

    section("In the app: Delete car on a card, with a confirmation");
    let chromium = null;
    try { ({ chromium } = await import("playwright")); } catch { /* no browser here: the API legs above stand */ }
    if (chromium) {
      const viaUi = await plant("WO11392U");
      const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--no-proxy-server"] });
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await context.addCookies([...owner.jar.entries()].map(([name, value]) => ({ name, value: decodeURIComponent(value), domain: "127.0.0.1", path: "/" })));
        const page = await context.newPage();
        await page.goto(base + "/rent", { waitUntil: "domcontentloaded" });
        await page.click('[data-testid="button-rent-tab-cars"]');
        await page.waitForSelector(`[data-testid="button-owner-delete-car-${viaUi}"]`);
        check("a car off the list has Delete car", (await page.locator(`[data-testid="button-owner-delete-car-${viaUi}"]`).count()) === 1);
        check("a listed car has no Delete car", (await page.locator(`[data-testid="button-owner-delete-car-${live}"]`).count()) === 0);
        check("and still has Take off the list", (await page.locator(`[data-testid="button-owner-hide-car-${live}"]`).count()) === 1);
        const dismiss = page.locator('[data-testid="button-dismiss-push"]');
        if (await dismiss.isVisible().catch(() => false)) await dismiss.click().catch(() => {});

        let asked = "";
        page.once("dialog", async (d) => { asked = d.message(); await d.dismiss(); });
        await page.click(`[data-testid="button-owner-delete-car-${viaUi}"]`);
        await page.waitForTimeout(500);
        check("it asks before deleting, naming the car", /Delete your 2022 TEST Withdraw \(WO11392U\)\? This cannot be undone\./.test(asked), asked);
        check("saying no deletes nothing", await exists(viaUi));

        page.once("dialog", (d) => d.accept());
        const [resp] = await Promise.all([
          page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes(`/api/rent/my-cars/${viaUi}`), { timeout: 15_000 }),
          page.click(`[data-testid="button-owner-delete-car-${viaUi}"]`),
        ]);
        check("saying yes deletes it", resp.status() === 200 && !(await exists(viaUi)), String(resp.status()));
        await page.waitForSelector(`[data-testid="button-owner-delete-car-${viaUi}"]`, { state: "detached", timeout: 10_000 });
        check("and the card leaves the screen", (await page.locator(`[data-testid="button-owner-delete-car-${viaUi}"]`).count()) === 0);
      } finally { await browser.close(); }
    }
  } finally {
    if (carIds.length) {
      await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[])", [carIds]);
      await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds]);
    }
  }
}
