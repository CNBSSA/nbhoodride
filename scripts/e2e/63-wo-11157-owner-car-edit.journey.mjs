import { Session, check, section, FIXTURES, tinyPng, tinyPdf } from "./harness.mjs";

const REVIEW_PROBLEM = "PG Ride has not checked the papers yet.";
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

/** WO #11157 — private owner edit doorway, prefilled form, PATCH save. Funnel #836 verdict 7758165969. */

const RENTAL_CAR_SNAP_SQL =
  "SELECT status, owner_user_id, review_status, review_note, license_plate, color FROM rental_cars WHERE id=$1";

async function snapRentalCar(db, carId) {
  const { rows: [row] } = await db.query(RENTAL_CAR_SNAP_SQL, [carId]);
  if (!row) throw new Error(`snapRentalCar: no row ${carId}`);
  return row;
}

const RESTORE_GREEN_LABEL = "snapshot restore green: rental_cars row matches snap";

async function restoreRentalCar(db, carId, snap, restoreTally) {
  restoreTally.expected += 1;
  await db.query(
    `UPDATE rental_cars SET status=$2, owner_user_id=$3, review_status=$4, review_note=$5, license_plate=$6, color=$7, updated_at=NOW() WHERE id=$1`,
    [carId, snap.status, snap.owner_user_id, snap.review_status, snap.review_note, snap.license_plate, snap.color],
  );
  const after = await snapRentalCar(db, carId);
  if (check(RESTORE_GREEN_LABEL, JSON.stringify(after) === JSON.stringify(snap), JSON.stringify({ after, snap }))) restoreTally.passed += 1;
}

async function assertAppliedMutation(db, carId, expected, note) {
  const row = await snapRentalCar(db, carId);
  for (const [col, want] of Object.entries(expected)) {
    const got = row[col];
    const ok = want === null ? got === null : String(got) === String(want);
    check(`applied mutation ${note}: ${col}`, ok, `expected ${want} got ${got}`);
  }
}

function createMutationCaseTracker() {
  let current = null;
  return {
    begin(caseName, expectedFailLabels) {
      current = { caseName, expectedFailLabels, passFailLabels: [] };
    },
    mcheck(label, ok, detail = "") {
      const pass = check(label, ok, detail);
      if (current && label.startsWith("FAIL ") && ok) current.passFailLabels.push(label);
      return pass;
    },
    end() {
      if (!current) return;
      const { caseName, expectedFailLabels, passFailLabels } = current;
      check(
        `mutation case ${caseName}: FAIL label count`,
        passFailLabels.length === expectedFailLabels.length,
        `expected ${expectedFailLabels.length} got ${passFailLabels.length}: ${JSON.stringify(passFailLabels)}`,
      );
      for (const label of expectedFailLabels) {
        const n = passFailLabels.filter((l) => l === label).length;
        check(`mutation case ${caseName}: ${label}`, n === 1, `count=${n}`);
      }
      current = null;
    },
  };
}

// The "Stay in the loop" notification prompt rises over the foot of a phone
// screen a few seconds after the page opens, and since the photo gallery was
// added to each card it covers the card's buttons. A person taps "Not now";
// so does the journey.
async function dismissPushPrompt(page) {
  const close = page.locator('[data-testid="button-dismiss-push"]');
  if (await close.isVisible().catch(() => false)) await close.click().catch(() => {});
}

async function clickPatchStatus(page, testid, note) {
  const sel = `[data-testid="${testid}"]`;
  await dismissPushPrompt(page);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/rent/my-cars/"), { timeout: 15_000 }),
    page.click(sel),
  ]);
  const json = await resp.json().catch(() => ({}));
  check(`${note}: PATCH HTTP status`, resp.status() === 200, String(resp.status()));
  check(`${note}: response status field`, typeof json.status === "string", JSON.stringify(json));
  return json;
}

export async function run({ base, db }) {
  const mut = createMutationCaseTracker();
  const restoreTally = { expected: 0, passed: 0 };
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
  const trackUpload = (p) => {
    const id = pathId(p);
    if (id) uploadPaths.push(id);
    return p;
  };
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
    // The accounts and their sessions stay, as in every other journey: the
    // sessions table has no user column, and a user who was given the welcome
    // credit has a ledger row that is never deleted.
    for (const id of ids) {
      await db.query("DELETE FROM rental_owner_profiles WHERE user_id=$1", [id]);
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

    section("Safeguards: ownership, foreign uploads, wrong-type upload");
    const ownerPatchOk = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Silver" });
    check("owner can patch their own car", ownerPatchOk.status === 200);
    const { rows: [strangerUser] } = await db.query("SELECT id FROM users WHERE email=$1", [FIXTURES.driver.email]);
    const ownSnap = await snapRentalCar(db, carId);
    mut.begin("ownership", ["FAIL ownership: real owner gets 404 while car is temporarily reassigned"]);
    await db.query("UPDATE rental_cars SET owner_user_id=$1 WHERE id=$2", [strangerUser.id, carId]);
    await assertAppliedMutation(db, carId, { owner_user_id: strangerUser.id }, "ownership-reassign");
    const ownerLost = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Red" });
    mut.mcheck("FAIL ownership: real owner gets 404 while car is temporarily reassigned", ownerLost.status === 404, JSON.stringify(ownerLost.json));
    mut.end();
    await restoreRentalCar(db, carId, ownSnap, restoreTally);
    const ownerBack = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Silver" });
    check("ownership restored: owner patch succeeds again", ownerBack.status === 200);
    check("a stranger cannot edit the owner's car", (await stranger.req("PATCH", `/api/rent/my-cars/${carId}`, { dailyPrice: 1 })).status === 404);
    const strangerDoc = await upload(stranger, true);
    check("a foreign document upload is refused", (await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { registrationDocUrl: strangerDoc })).status === 403);
    const strangerPhoto = await upload(stranger, false);
    check("a foreign car photo upload is refused", (await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { photos: [photos[0], photos[1], photos[2], strangerPhoto] })).status === 403);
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

    section("Mutation: doorway — PATCH list hides edit doorway, snapshot restore hidden");
    const doorSnap = await snapRentalCar(db, carId);
    mut.begin("doorway", ["FAIL doorway: listed car is not hidden"]);
    const listPatch = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { status: "listed" });
    check("doorway list PATCH HTTP status", listPatch.status === 200, JSON.stringify(listPatch.json));
    check("doorway list PATCH response status listed", listPatch.json?.status === "listed", JSON.stringify(listPatch.json));
    await assertAppliedMutation(db, carId, { status: "listed" }, "doorway-list");
    const listedGet = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
    mut.mcheck("FAIL doorway: listed car is not hidden", listedGet?.status === "listed", JSON.stringify(listedGet?.status));
    mut.end();
    const hidePatch = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { status: "hidden" });
    check("doorway hide PATCH HTTP status", hidePatch.status === 200, JSON.stringify(hidePatch.json));
    check("doorway hide PATCH response status hidden", hidePatch.json?.status === "hidden", JSON.stringify(hidePatch.json));
    await restoreRentalCar(db, carId, doorSnap, restoreTally);

    section("Mutation: pending-review return on reviewed-field change");
    mut.begin("pending-review", ["FAIL pending-review: reviewed-field change returns car to pending"]);
    const replate = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { licensePlate: "WO11158" });
    check("pending-review replate PATCH HTTP status", replate.status === 200, JSON.stringify(replate.json));
    await assertAppliedMutation(db, carId, { review_status: "pending", review_note: null, license_plate: "WO11158" }, "pending-review-replate");
    mut.mcheck(
      "FAIL pending-review: reviewed-field change returns car to pending",
      replate.json?.reviewStatus === "pending" && replate.json?.reviewNote === null,
      JSON.stringify(replate.json),
    );
    mut.end();

    section("UI: title doorway, edit SAVE, prefill, list/hide neighbour (browser)");
    const approveAfterPending = await admin.req("POST", `/api/admin/rental/cars/${carId}/review`, { decision: "approve" });
    check("re-approve after pending-review mutation: HTTP status", approveAfterPending.status === 200, JSON.stringify(approveAfterPending.json));
    const plateRestore = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { licensePlate: "WO11157" });
    check("restore plate PATCH HTTP status", plateRestore.status === 200, JSON.stringify(plateRestore.json));
    check("restore plate returns pending review", plateRestore.json?.reviewStatus === "pending" && plateRestore.json?.reviewNote === null, JSON.stringify(plateRestore.json));
    const approvePlate = await admin.req("POST", `/api/admin/rental/cars/${carId}/review`, { decision: "approve" });
    check("re-approve after plate restore: HTTP status", approvePlate.status === 200, JSON.stringify(approvePlate.json));
    const colorPrep = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Blue" });
    check("colour prep PATCH HTTP status", colorPrep.status === 200, JSON.stringify(colorPrep.json));
    check("colour prep leaves review approved", colorPrep.json?.reviewStatus === "approved" && colorPrep.json?.color === "Blue", JSON.stringify(colorPrep.json));
    let chromium;
    try {
      ({ chromium } = await import("playwright"));
    } catch (err) {
      check("playwright is available for the browser leg", false, String(err?.message ?? err));
    }
    if (chromium) {
      const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--no-proxy-server"] });
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      // The owner's own signed-in session, carried into the browser as
      // journey 74 does. Signing in from the page does not work here: the
      // session cookie is Secure and this server answers on plain http, so
      // the browser never kept it and My cars showed the sign-in prompt.
      const loginUi = async () => {
        await page.context().addCookies([...owner.jar.entries()].map(([name, value]) => ({
          name, value: decodeURIComponent(value), domain: "127.0.0.1", path: "/",
        })));
        await page.goto(base + "/rent", { waitUntil: "domcontentloaded" });
        await page.click('[data-testid="button-rent-tab-cars"]');
        await page.waitForSelector('[data-testid="my-cars"]');
      };
      try {
        await loginUi();
        check("hidden car card is rendered", (await page.locator(`[data-testid="card-owner-car-${carId}"]`).count()) === 1);
        check(
          "Edit car and title doorway exist on hidden car",
          (await page.locator(`[data-testid="button-owner-edit-car-${carId}"]`).count()) === 1 &&
            (await page.locator(`[data-testid="button-owner-open-car-${carId}"]`).count()) === 1,
        );
        await page.click(`[data-testid="button-owner-open-car-${carId}"]`);
        await page.waitForSelector(`[data-testid="form-owner-car-edit-${carId}"]`);
        const prefill = await page.evaluate(() => ({
          make: document.querySelector('[data-testid="input-owner-make"]')?.value ?? "",
          model: document.querySelector('[data-testid="input-owner-model"]')?.value ?? "",
          year: document.querySelector('[data-testid="input-owner-year"]')?.value ?? "",
          color: document.querySelector('[data-testid="input-owner-color"]')?.value ?? "",
          plate: document.querySelector('[data-testid="input-owner-licensePlate"]')?.value ?? "",
          vin: document.querySelector('[data-testid="input-owner-vin"]')?.value ?? "",
          daily: document.querySelector('[data-testid="input-owner-dailyPrice"]')?.value ?? "",
          deposit: document.querySelector('[data-testid="input-owner-deposit"]')?.value ?? "",
          extra: document.querySelector('[data-testid="input-owner-extraMileFee"]')?.value ?? "",
          late: document.querySelector('[data-testid="input-owner-lateHourFee"]')?.value ?? "",
          inspect: document.querySelector('[data-testid="input-owner-inspectionExpires"]')?.value ?? "",
          reg: document.querySelector('[data-testid="input-owner-registrationExpires"]')?.value ?? "",
          ins: document.querySelector('[data-testid="input-owner-insuranceExpires"]')?.value ?? "",
          pickup: document.querySelector('[data-testid="input-owner-pickup"]')?.value ?? "",
          photos: document.querySelector('[data-testid="button-owner-photos"]')?.textContent ?? "",
          regDoc: document.querySelector('[data-testid="button-owner-doc-registration"]')?.textContent ?? "",
          insDoc: document.querySelector('[data-testid="button-owner-doc-insurance"]')?.textContent ?? "",
          inspDoc: document.querySelector('[data-testid="button-owner-doc-inspection"]')?.textContent ?? "",
          ownDoc: document.querySelector('[data-testid="button-owner-doc-ownership"]')?.textContent ?? "",
        }));
        check("prefill make/model/year/colour", prefill.make === "Toyota" && prefill.model === "Corolla" && prefill.year === String(new Date().getUTCFullYear() - 4) && prefill.color === "Blue", JSON.stringify(prefill));
        check("prefill plate, VIN, and fees to the cent", prefill.plate === "WO11157" && prefill.vin === "1NXBR32E36Z000157" && prefill.daily === price && prefill.deposit === deposit && prefill.extra === extraMile && prefill.late === lateHour, JSON.stringify(prefill));
        check("prefill expiry dates and pick-up address", prefill.inspect === inAYear && prefill.reg === inAYear && prefill.ins === inAYear && /14 Oak St/.test(prefill.pickup), JSON.stringify({ inspect: prefill.inspect, pickup: prefill.pickup }));
        check("prefill shows four photos and checked papers", /\(4 added\)/.test(prefill.photos) && /registration card ✓/.test(prefill.regDoc) && /insurance card ✓/.test(prefill.insDoc) && /inspection certificate ✓/.test(prefill.inspDoc) && /proof of ownership ✓/.test(prefill.ownDoc), JSON.stringify(prefill));
        await page.fill('[data-testid="input-owner-color"]', "Navy");
        await page.click(`[data-testid="button-owner-save-car-edit-${carId}"]`);
        await page.waitForSelector(`[data-testid="form-owner-car-edit-${carId}"]`, { state: "detached" });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.click('[data-testid="button-rent-tab-cars"]');
        await page.waitForSelector(`[data-testid="card-owner-car-${carId}"]`);
        const afterSave = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
        check("UI save persisted colour Navy", afterSave?.color === "Navy", JSON.stringify(afterSave?.color));
        check("UI save left fees to the cent", afterSave?.dailyPrice === price && afterSave?.deposit === deposit && afterSave?.extraMileFee === extraMile && afterSave?.lateHourFee === lateHour, JSON.stringify(afterSave));
        check("create neighbour: List a car opens the send form", await (async () => {
          await page.click('[data-testid="button-owner-add-car"]');
          const n = await page.locator('[data-testid="form-owner-car"]').count();
          await page.click('[data-testid="button-owner-add-car"]');
          return n === 1;
        })());
        const uiListSnap = await snapRentalCar(db, carId);
        await page.waitForSelector(`[data-testid="button-owner-list-car-${carId}"]`);
        const listedJson = await clickPatchStatus(page, `button-owner-list-car-${carId}`, "browser List for rent");
        check("browser list response status listed", listedJson.status === "listed", JSON.stringify(listedJson));
        await page.waitForSelector(`[data-testid="button-owner-hide-car-${carId}"]`);
        check(
          "listed neighbour hides Edit doorway",
          (await page.locator(`[data-testid="button-owner-edit-car-${carId}"]`).count()) === 0 &&
            (await page.locator(`[data-testid="button-owner-hide-car-${carId}"]`).count()) === 1,
        );
        await page.click(`[data-testid="button-owner-open-car-${carId}"]`);
        check("title doorway does not open edit while listed", (await page.locator(`[data-testid="form-owner-car-edit-${carId}"]`).count()) === 0);
        const hiddenJson = await clickPatchStatus(page, `button-owner-hide-car-${carId}`, "browser Take off the list");
        check("browser hide response status hidden", hiddenJson.status === "hidden", JSON.stringify(hiddenJson));
        await page.waitForSelector(`[data-testid="button-owner-edit-car-${carId}"]`);
        check(
          "hidden again shows Edit doorway and title opener",
          (await page.locator(`[data-testid="button-owner-edit-car-${carId}"]`).count()) === 1 &&
            (await page.locator(`[data-testid="button-owner-open-car-${carId}"]`).count()) === 1,
        );
        await restoreRentalCar(db, carId, uiListSnap, restoreTally);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.click('[data-testid="button-rent-tab-cars"]');
        await page.waitForSelector(`[data-testid="button-owner-edit-car-${carId}"]`);
        check("after snapshot restore hidden card shows Edit again", (await page.locator(`[data-testid="button-owner-edit-car-${carId}"]`).count()) === 1);
      } finally {
        await browser.close();
      }
    }

    section("Collected rental still blocks reviewed-field edits");
    const collectedApprove = await admin.req("POST", `/api/admin/rental/cars/${carId}/review`, { decision: "approve" });
    check("collected leg admin approve HTTP status", collectedApprove.status === 200, JSON.stringify(collectedApprove.json));
    check(
      "collected leg admin approve reviewStatus approved",
      collectedApprove.json?.reviewStatus === "approved",
      JSON.stringify(collectedApprove.json),
    );
    check(
      "collected leg admin approve status hidden",
      collectedApprove.json?.status === "hidden",
      JSON.stringify(collectedApprove.json),
    );
    const collectedList = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { status: "listed" });
    check("collected leg owner list PATCH HTTP status", collectedList.status === 200, JSON.stringify(collectedList.json));
    check(
      "collected leg owner list PATCH response status listed",
      collectedList.json?.status === "listed",
      JSON.stringify(collectedList.json),
    );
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
    check(
      "snapshot restore green passed count",
      restoreTally.passed === restoreTally.expected,
      `expected ${restoreTally.expected} passed ${restoreTally.passed}`,
    );
  } finally {
    await cleanup();
  }
}