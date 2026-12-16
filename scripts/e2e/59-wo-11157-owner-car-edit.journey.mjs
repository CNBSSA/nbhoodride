import { Session, check, section, FIXTURES, tinyPng, tinyPdf } from "./harness.mjs";

const REVIEW_PROBLEM = "PG Ride has not checked the papers yet.";
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

/**
 * WO #11157 — a private owner can complete photos and papers on a car already
 * sent for review (non-listed card Edit/title doorway, prefilled form, PATCH save).
 * Verdict 7756327070.
 */
export async function run({ base, db }) {
  const admin = new Session(base);
  await admin.login(FIXTURES.admin.email);
  const owner = new Session(base);
  await owner.csrf();
  const stranger = new Session(base);
  await stranger.login(FIXTURES.driver.email);
  const email = `e2e-wo11157-${Date.now()}@example.com`;
  const ids = [];
  const carIds = [];
  const bookingIds = [];
  const uploadPaths = [];
  const pathId = (p) => {
    if (!p) return null;
    const m = String(p).match(/db-upload\/([0-9a-f-]{36})/i);
    return m ? m[1] : null;
  };
  const trackUpload = (p) => { const id = pathId(p); if (id) uploadPaths.push(id); return p; };
  const upload = async (session, pdf = false) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    const ok = (await session.req("PUT", path, pdf ? tinyPdf() : tinyPng(), { "Content-Type": pdf ? "application/pdf" : "image/png" })).status === 200;
    return ok ? trackUpload(path) : null;
  };
  const inDays = (d) => {
    const t = new Date(Date.now() + d * 86400_000);
    t.setUTCHours(10, 0, 0, 0);
    return t.toISOString().slice(0, 10);
  };
  const inAYear = inDays(365);
  const price = "55.55";
  const deposit = "250.00";
  const extraMile = "0.40";
  const lateHour = "15.00";

  const cleanup = async () => {
    for (const id of bookingIds) {
      const r = await db.query("DELETE FROM rental_bookings WHERE id=$1", [id]);
      if (r.rowCount !== 1) throw new Error(`cleanup: rental_bookings ${id} delete count ${r.rowCount}`);
    }
    for (const id of carIds) {
      const r = await db.query("DELETE FROM rental_bookings WHERE car_id=$1", [id]);
      if (r.rowCount > 0) throw new Error(`cleanup: unexpected bookings on car ${id}: ${r.rowCount}`);
      const c = await db.query("DELETE FROM rental_cars WHERE id=$1", [id]);
      if (c.rowCount !== 1) throw new Error(`cleanup: rental_cars ${id} delete count ${c.rowCount}`);
    }
    for (const oid of uploadPaths) {
      const r = await db.query("DELETE FROM stored_objects WHERE id=$1", [oid]);
      if (r.rowCount !== 1) throw new Error(`cleanup: stored_objects ${oid} delete count ${r.rowCount}`);
    }
    for (const id of ids) {
      await db.query("DELETE FROM sessions WHERE user_id=$1", [id]);
      await db.query("DELETE FROM rental_owner_profiles WHERE user_id=$1", [id]);
      const r = await db.query("DELETE FROM users WHERE id=$1", [id]);
      if (r.rowCount !== 1) throw new Error(`cleanup: users ${id} delete count ${r.rowCount}`);
    }
  };

  try {
    section("Owner signs up and sends an incomplete private car");
    await owner.req("POST", "/api/auth/signup", { email, password: "Str0ng!Pass123", firstName: "Pat", lastName: "Owner", phone: "2405550199", termsAccepted: true, privacyAccepted: true });
    const { rows: [user] } = await db.query("SELECT id FROM users WHERE email=$1", [email]);
    ids.push(user.id);
    await admin.req("POST", `/api/admin/users/${user.id}/approve`, {});
    await owner.login(email, "Str0ng!Pass123");
    const made = await owner.req("POST", "/api/rent/my-cars", {
      make: "Toyota", model: "Corolla", year: new Date().getUTCFullYear() - 4, color: "Silver", seats: 5, licensePlate: "WO11157",
      vin: "", dailyPrice: price, deposit, extraMileFee: extraMile, lateHourFee: lateHour, milesPerDay: 150, photos: [],
      registrationDocUrl: "", insuranceDocUrl: "", inspectionDocUrl: "", ownershipDocUrl: "",
      inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
      pickupLocation: { lat: 38.9073, lng: -76.7781, address: "14 Oak St, Bowie, MD" },
    });
    const carId = made.json?.id;
    carIds.push(carId);
    check("incomplete car is hidden and waiting for PG Ride", made.status === 200 && made.json?.reviewStatus === "pending" && made.json?.status === "hidden", JSON.stringify(made.json));
    let listed = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
    check("checklist names missing photos and papers", listed?.problems?.length >= 5, JSON.stringify(listed?.problems));

    section("Owner completes missing items through PATCH (edit save path)");
    const p1 = await upload(owner);
    check("adding the first photo saves", (await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { photos: [p1] })).json?.photos?.length === 1);
    const photos = [p1, await upload(owner), await upload(owner), await upload(owner)];
    check("four photos save together", (await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { photos })).json?.photos?.length === 4);
    const reg = await upload(owner, true);
    check("registration paper saves alone", Boolean((await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { registrationDocUrl: reg })).json?.registrationDocUrl));
    const ins = await upload(owner);
    check("insurance paper saves alone", Boolean((await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { insuranceDocUrl: ins })).json?.insuranceDocUrl));
    const insp = await upload(owner, true);
    check("inspection paper saves alone", Boolean((await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { inspectionDocUrl: insp })).json?.inspectionDocUrl));
    const own = await upload(owner, true);
    const complete = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { ownershipDocUrl: own, vin: "1NXBR32E36Z000157" });
    check("ownership paper and VIN complete the specimen", complete.status === 200 && complete.json?.ownershipDocUrl && complete.json?.vin === "1NXBR32E36Z000157", JSON.stringify(complete.json?.problems));
    listed = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
    check("after completion the only qualification problem is PG Ride review", listed?.problems?.length === 1 && listed.problems[0] === REVIEW_PROBLEM, JSON.stringify(listed?.problems));
    check("money fields round-trip to the cent unchanged", listed?.dailyPrice === price && listed?.deposit === deposit && listed?.extraMileFee === extraMile && listed?.lateHourFee === lateHour, JSON.stringify({ dailyPrice: listed?.dailyPrice, deposit: listed?.deposit, extraMileFee: listed?.extraMileFee, lateHourFee: listed?.lateHourFee }));

    section("UI: hidden card Edit/title doorway, prefill, neighbours (browser)");
    let chromium;
    try {
      ({ chromium } = await import("playwright"));
    } catch (err) {
      check("playwright is available for the browser leg", false, String(err?.message ?? err));
    }
    if (chromium) {
    const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--no-proxy-server"] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const loginUi = async () => {
      await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
      const status = await page.evaluate(async ({ email, password }) => {
        await fetch("/api/csrf", { credentials: "include" });
        const t = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        return (await fetch("/api/auth/email-login", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(t) }, body: JSON.stringify({ email, password }), credentials: "include" })).status;
      }, { email, password: "Str0ng!Pass123" });
      if (status !== 200) throw new Error(`UI login failed: ${status}`);
      await page.goto(base + "/rent", { waitUntil: "domcontentloaded" });
      await page.click('[data-testid="button-rent-tab-cars"]');
      await page.waitForSelector('[data-testid="my-cars"]');
    };
    try {
      await loginUi();
      check("hidden car card is rendered", (await page.locator(`[data-testid="card-owner-car-${carId}"]`).count()) === 1);
      check("Edit car and title doorway exist on hidden car", (await page.locator(`[data-testid="button-owner-edit-car-${carId}"]`).count()) === 1 && (await page.locator(`[data-testid="button-owner-open-car-${carId}"]`).count()) === 1);
      await page.click(`[data-testid="button-owner-edit-car-${carId}"]`);
      await page.waitForSelector(`[data-testid="form-owner-car-edit-${carId}"]`);
      const prefill = await page.evaluate(() => ({
        make: (document.querySelector('[data-testid="input-owner-make"]'))?.value ?? "",
        model: (document.querySelector('[data-testid="input-owner-model"]'))?.value ?? "",
        year: (document.querySelector('[data-testid="input-owner-year"]'))?.value ?? "",
        color: (document.querySelector('[data-testid="input-owner-color"]'))?.value ?? "",
        plate: (document.querySelector('[data-testid="input-owner-licensePlate"]'))?.value ?? "",
        vin: (document.querySelector('[data-testid="input-owner-vin"]'))?.value ?? "",
        daily: (document.querySelector('[data-testid="input-owner-dailyPrice"]'))?.value ?? "",
        deposit: (document.querySelector('[data-testid="input-owner-deposit"]'))?.value ?? "",
        extra: (document.querySelector('[data-testid="input-owner-extraMileFee"]'))?.value ?? "",
        late: (document.querySelector('[data-testid="input-owner-lateHourFee"]'))?.value ?? "",
        inspect: (document.querySelector('[data-testid="input-owner-inspectionExpires"]'))?.value ?? "",
        reg: (document.querySelector('[data-testid="input-owner-registrationExpires"]'))?.value ?? "",
        ins: (document.querySelector('[data-testid="input-owner-insuranceExpires"]'))?.value ?? "",
        pickup: (document.querySelector('[data-testid="input-owner-pickup"]'))?.value ?? "",
        photos: document.querySelector('[data-testid="button-owner-photos"]')?.textContent ?? "",
        regDoc: document.querySelector('[data-testid="button-owner-doc-registration"]')?.textContent ?? "",
        insDoc: document.querySelector('[data-testid="button-owner-doc-insurance"]')?.textContent ?? "",
        inspDoc: document.querySelector('[data-testid="button-owner-doc-inspection"]')?.textContent ?? "",
        ownDoc: document.querySelector('[data-testid="button-owner-doc-ownership"]')?.textContent ?? "",
      }));
      check("prefill make/model/year/colour", prefill.make === "Toyota" && prefill.model === "Corolla" && prefill.year === String(new Date().getUTCFullYear() - 4) && prefill.color === "Silver", JSON.stringify(prefill));
      check("prefill plate, VIN, and fees to the cent", prefill.plate === "WO11157" && prefill.vin === "1NXBR32E36Z000157" && prefill.daily === price && prefill.deposit === deposit && prefill.extra === extraMile && prefill.late === lateHour, JSON.stringify(prefill));
      check("prefill expiry dates and pick-up address", prefill.inspect === inAYear && prefill.reg === inAYear && prefill.ins === inAYear && /14 Oak St/.test(prefill.pickup), JSON.stringify({ inspect: prefill.inspect, pickup: prefill.pickup }));
      check("prefill shows four photos and checked papers", /\(4 added\)/.test(prefill.photos) && /registration card ✓/.test(prefill.regDoc) && /insurance card ✓/.test(prefill.insDoc) && /inspection certificate ✓/.test(prefill.inspDoc) && /proof of ownership ✓/.test(prefill.ownDoc), JSON.stringify(prefill));
      check("save-edit control is present", (await page.locator(`[data-testid="button-owner-save-car-edit-${carId}"]`).count()) === 1);
      await page.click(`[data-testid="button-owner-cancel-edit-${carId}"]`);
      check("create neighbour: List a car opens the send form", await (async () => {
        await page.click('[data-testid="button-owner-add-car"]');
        const n = await page.locator('[data-testid="form-owner-car"]').count();
        await page.click('[data-testid="button-owner-add-car"]');
        return n === 1;
      })());
      const { rows: [beforeListed] } = await db.query("SELECT status FROM rental_cars WHERE id=$1", [carId]);
      await db.query("UPDATE rental_cars SET status='listed' WHERE id=$1", [carId]);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.click('[data-testid="button-rent-tab-cars"]');
      check("listed neighbour hides Edit doorway", (await page.locator(`[data-testid="button-owner-edit-car-${carId}"]`).count()) === 0 && (await page.locator(`[data-testid="button-owner-hide-car-${carId}"]`).count()) === 1);
      await db.query("UPDATE rental_cars SET status=$2 WHERE id=$1", [carId, beforeListed.status]);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.click('[data-testid="button-rent-tab-cars"]');
      check("after restore hidden card shows Edit again", (await page.locator(`[data-testid="button-owner-edit-car-${carId}"]`).count()) === 1);
    } finally {
      await browser.close();
    }
    }

    section("Mutation: doorway — listed status hides edit, then restored");
    const doorBefore = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId)?.status;
    await db.query("UPDATE rental_cars SET status='listed' WHERE id=$1", [carId]);
    const listedGet = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
    check("FAIL doorway: listed car is not hidden", listedGet?.status === "listed", JSON.stringify(listedGet?.status));
    await db.query("UPDATE rental_cars SET status=$2 WHERE id=$1", [carId, doorBefore ?? "hidden"]);
    const hiddenGet = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
    check("doorway restored: car hidden again", hiddenGet?.status === "hidden", JSON.stringify(hiddenGet?.status));

    section("Safeguards: ownership, foreign uploads, wrong-type upload");
    const ownerPatchOk = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Silver" });
    check("owner can patch their own car", ownerPatchOk.status === 200);
    const { rows: [strangerUser] } = await db.query("SELECT id FROM users WHERE email=$1", [FIXTURES.driver.email]);
    await db.query("UPDATE rental_cars SET owner_user_id=$1 WHERE id=$2", [strangerUser.id, carId]);
    const ownerLost = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Red" });
    check("FAIL ownership: real owner gets 404 while car is temporarily reassigned", ownerLost.status === 404, JSON.stringify(ownerLost.json));
    await db.query("UPDATE rental_cars SET owner_user_id=$1 WHERE id=$2", [user.id, carId]);
    const ownerBack = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Silver" });
    check("ownership restored: owner patch succeeds again", ownerBack.status === 200);
    check("a stranger cannot edit the owner's car", (await stranger.req("PATCH", `/api/rent/my-cars/${carId}`, { dailyPrice: 1 })).status === 404);
    const strangerDoc = await upload(stranger, true);
    check("a foreign document upload is refused", (await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { registrationDocUrl: strangerDoc })).status === 403);
    const pdfOnly = await upload(owner, true);
    check("wrong-type upload is refused at save (PDF in photo list)", (await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { photos: [photos[0], photos[1], photos[2], pdfOnly] })).status === 400);

    section("PG Ride approval clears review problem");
    await owner.req("PUT", "/api/rent/owner-payout", { payoutMethod: "zelle", payoutDetails: "owner@example.com" });
    await admin.req("POST", `/api/admin/rental/cars/${carId}/review`, { decision: "approve" });
    const approved = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
    check("PG Ride approval is on file", approved?.reviewStatus === "approved");
    check("after approval qualification problems are cleared", approved?.problems?.length === 0, JSON.stringify(approved?.problems));
    const recolor = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Blue" });
    check("a non-reviewed field edit does not reset review", recolor.json?.reviewStatus === "approved" && recolor.json?.color === "Blue");

    section("Mutation: pending-review return on reviewed-field change");
    await db.query("UPDATE rental_cars SET review_status='approved', review_note=NULL WHERE id=$1", [carId]);
    const replate = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { licensePlate: "WO11158" });
    check("FAIL pending-review: reviewed-field change returns car to pending", replate.json?.reviewStatus === "pending" && replate.json?.reviewNote === null, JSON.stringify(replate.json));

    section("Collected rental still blocks reviewed-field edits");
    await admin.req("POST", `/api/admin/rental/cars/${carId}/review`, { decision: "approve" });
    await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { status: "listed" });
    const { rows: [renterRow] } = await db.query("SELECT id FROM users WHERE email=$1", [FIXTURES.rider.email]);
    const starts = new Date(Date.now() + 86400_000);
    const ends = new Date(Date.now() + 3 * 86400_000);
    const { rows: [booking] } = await db.query(
      `INSERT INTO rental_bookings (id, car_id, renter_id, status, starts_at, ends_at, days, daily_price, rental_total, deposit, miles_allowed, licence_number, licence_image_url, collected_at)
       VALUES (gen_random_uuid(), $1, $2, 'collected', $3, $4, 2, '55.55', '111.10', '250.00', 300, 'D123', '/api/objects/db-upload/00000000-0000-4000-8000-000000000001', NOW())
       RETURNING id`,
      [carId, renterRow.id, starts, ends],
    );
    bookingIds.push(booking.id);
    const { rows: [{ rental_total: rt }] } = await db.query("SELECT rental_total FROM rental_bookings WHERE id=$1", [booking.id]);
    check("collected booking money is $111.10 to the cent (2 days x $55.55)", rt === "111.10", rt);
    const blocked = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { make: "Honda" });
    check("reviewed-field edit is refused while the car is out", blocked.status === 409 && /out on a rental/.test(blocked.json?.message ?? ""), JSON.stringify(blocked.json));
  } finally {
    await cleanup();
  }
}