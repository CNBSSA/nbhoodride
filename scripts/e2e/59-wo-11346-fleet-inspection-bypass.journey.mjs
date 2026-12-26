import { Session, check, section, serverLog, startServer, stopServer, FIXTURES, tinyPng, tinyPdf, rentBookWithConsent, driverRentPaymentConsent, rentalStripeStub } from "./harness.mjs";

/**
 * Work #11346 — fictitious complete-car end-to-end proof (Keith Gate 1 cure 2).
 *
 * A company car an admin has exempted by name (the per-car grant, Chairman
 * 20 Dec 2026) skips safety-inspection as a listing/sweep blocker; every other
 * company car needs its inspection date, and the field stays. Private rental cars keep mandatory checked inspection and are not blocked by
 * model-year age alone. Registration and insurance stay hard for both.
 *
 * Uses generated TEST PNG/PDF fixtures only — no real car, person, live data,
 * fake fleet inspection date, or payment charge. Stripe is unreachable here;
 * booking/confirm/collect legs prove refusals and that nothing is charged.
 *
 * Licence specimen (Gate 1): a first-time fictitious renter with NO row in
 * rental_renters — blank number and missing photo each refuse 400 exactly;
 * then number + photo + dates succeed. Never the harness rider (seeded licence).
 *
 * Cure 2 (Gate 1 NOT A PASS): dedicated fictitious driver so request/assign/
 * handover run unconditionally; planted active assignment proves real take-back;
 * return settlement pinned to the cent ($45 / $205 / $0) with exact returned+failed;
 * warnings asserted per plate (fleet registration present, fleet inspection absent,
 * private inspection present); overlapping request exact 409; lapsed hard document
 * refused at confirm and at collect; uncleared record stops hand-over. No
 * conditional pass, no `||` that can hide a refusal.
 *
 * Callers / embedders covered (impact map):
 *   shared/rental.ts — qualificationProblems, expiryWarnings, settleReturn, quoteRental
 *   server/rental/cars.ts — createFleetCar, updateCar, listAllCars, listAvailableCars, getListedCar, publicCar, holdingBookings
 *   server/rental/owners.ts — create/list/update private, owner confirm/collect
 *   server/rental/bookings.ts — requestRental, confirmRental, collectRental, returnRental, settleRental, quoteFor
 *   server/rental/renters.ts — saveRenterFacts (blank/missing), driving-record admin clear
 *   server/rental/drivers.ts — offeredCars, requestFleetCar, assign, handover, takeBackFleetCar, decline
 *   server/rental/sweep.ts — hide + warnings:true opsAlert
 *   client RentPage / RentalPanel doors only via rentalEnabled config (layout/button = CI)
 * External fleet-account rules: unit-tested in shared/fleet.test.ts — not re-exercised here.
 *
 * Bites on the unfixed base (fleet missing inspection cannot list; old private
 * with valid inspection is age-blocked) and passes after the cure.
 */
export async function run({ db }) {
  // Since WO #11375 a rental request looks the saved card up with Stripe and
  // records the renter's consent to the exact charge, so this journey runs on
  // a server of its own with a loopback Stripe stand-in that lists the cards
  // and declines every charge (as journey 30 does): nothing is ever charged,
  // and hand-over still stops at the Stripe boundary.
  const stub = await rentalStripeStub({ pmId: "pm_e2e_wo11346", chargeMode: "decline" });
  stub.state.extraPmIds = ["pm_e2e_wo11346_r", "pm_e2e_wo11346_d"];
  const server = await startServer({ STRIPE_API_BASE_FOR_TESTS: stub.url, RENTAL_ENABLED: "true", VITE_STRIPE_PUBLIC_KEY: "pk_test_e2e_fake" });
  const base = server.base;
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const seededRenter = new Session(base); await seededRenter.login(FIXTURES.rider.email);
  const owner = new Session(base); await owner.csrf();
  const firstRenter = new Session(base); await firstRenter.csrf();
  const fleetDriver = new Session(base); await fleetDriver.csrf();
  const email = `e2e-wo11346-owner-${Date.now()}@example.com`;
  const renterEmail = `e2e-wo11346-renter-${Date.now()}@example.com`;
  const driverEmail = `e2e-wo11346-drv-${Date.now()}@example.com`;
  const ids = [];
  const carIds = [];
  const upload = async (session, pdf = false) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    return (await session.req("PUT", path, pdf ? tinyPdf() : tinyPng(), { "Content-Type": pdf ? "application/pdf" : "image/png" })).status === 200 ? path : null;
  };
  const inDays = (d, h = 10) => { const t = new Date(Date.now() + d * 86400_000); t.setUTCHours(h, 0, 0, 0); return t.toISOString(); };
  const yearsAgo = (y, extraDays = 0) => {
    const t = new Date(inDays(4));
    t.setUTCFullYear(t.getUTCFullYear() - y);
    return new Date(t.getTime() - extraDays * 86400_000).toISOString().slice(0, 10);
  };
  const inAYear = inDays(365);
  const pickup = { lat: 38.9073, lng: -76.7781, address: "WO11346 TEST lot, Bowie, MD" };
  const logShows = async (re) => {
    for (let i = 0; i < 25; i++) { if (re.test(serverLog(server))) return true; await new Promise((r) => setTimeout(r, 200)); }
    return false;
  };
  const { rows: [cardBefore] } = await db.query("SELECT stripe_customer_id, stripe_payment_method_id FROM users WHERE id=$1", [FIXTURES.rider.id]);
  await db.query("UPDATE users SET stripe_customer_id='cus_e2e_wo11346', stripe_payment_method_id='pm_e2e_wo11346' WHERE id=$1", [FIXTURES.rider.id]);

  try {
    section("1. Company-fleet car: create/edit, blockers, list without inspection");
    const fleetPhotos = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
    check("generated fleet photo fixtures uploaded", fleetPhotos.every(Boolean));
    const bare = await admin.req("POST", "/api/admin/rental/cars", {
      make: "TESTFleet", model: "Cursor", year: new Date().getUTCFullYear() - 2, color: "Silver",
      licensePlate: "WO46F01", dailyPrice: 49.5, deposit: 250, milesPerDay: 150, extraMileFee: 0.4, lateHourFee: 15,
      weeklyDriverRent: 200,
    });
    const fleetId = bare.json?.id; carIds.push(fleetId);
    check("fleet car created hidden, ownerKind fleet", bare.status === 200 && bare.json?.ownerKind === "fleet" && bare.json?.status === "hidden", JSON.stringify(bare.json?.message ?? bare.json));
    check("create wrote no inspection date (no fake/default)", bare.json?.inspectionExpires == null, JSON.stringify(bare.json?.inspectionExpires));

    const gaps = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { status: "listed" });
    const gapText = (gaps.json?.problems ?? []).join(" | ");
    check("incomplete company car without the grant names every gap, inspection included", gaps.status === 409
      && ["VIN", "photos", "Registration", "Insurance", "Pick-up"].every((w) => gapText.includes(w))
      && /Safety inspection is missing or expired/.test(gapText), gapText);
    check("a new company car is not exempt until an admin grants it", bare.json?.inspectionExempt === false, JSON.stringify(bare.json?.inspectionExempt));

    const fewPhotos = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, {
      vin: "1HGCM82633A004352", photos: fleetPhotos.slice(0, 2), registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup, status: "listed",
    });
    check("too few photos still blocks listing", fewPhotos.status === 409 && (fewPhotos.json?.problems ?? []).some((p) => /4 photos/.test(p)), JSON.stringify(fewPhotos.json?.problems));

    // Chairman's ruling, 20 Dec 2026: the "Inspection expires" field stays and
    // is the rule for every car not exempted by name.
    const noGrant = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, {
      vin: "1HGCM82633A004352", photos: fleetPhotos, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup, status: "listed",
    });
    check("without the grant, a fully papered company car with no inspection date is refused for inspection alone", noGrant.status === 409
      && JSON.stringify(noGrant.json?.problems) === JSON.stringify(["Safety inspection is missing or expired."]), JSON.stringify(noGrant.json?.problems));
    // A refused listing writes nothing, so the papers are sent again with the date.
    const withDate = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, {
      vin: "1HGCM82633A004352", photos: fleetPhotos, inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup, status: "listed",
    });
    check("without the grant, the inspection date in the box lists the car (the field works)", withDate.status === 200 && withDate.json?.status === "listed"
      && withDate.json?.inspectionExempt === false && new Date(withDate.json?.inspectionExpires).getTime() === new Date(inAYear).getTime(), JSON.stringify(withDate.json?.problems ?? withDate.json?.inspectionExpires));
    const dateCleared = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { inspectionExpires: null });
    check("without the grant, clearing the date hides the listed car naming inspection", dateCleared.status === 200 && dateCleared.json?.status === "hidden"
      && /inspection/i.test(dateCleared.json?.hiddenReason ?? ""), JSON.stringify({ s: dateCleared.json?.status, r: dateCleared.json?.hiddenReason }));
    const notABoolean = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { inspectionExempt: "true", status: "listed" });
    check("the grant is a plain on or off: a string is refused and nothing lists", notABoolean.status === 400, `${notABoolean.status} ${notABoolean.json?.message}`);

    const granted = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { inspectionExempt: true, status: "listed" });
    check("the admin grants this named car the exemption and it lists with no inspection date", granted.status === 200 && granted.json?.status === "listed"
      && granted.json?.inspectionExempt === true && granted.json?.inspectionExpires == null, JSON.stringify(granted.json?.problems ?? granted.json?.message ?? granted.json?.status));
    const { rows: [grantRow] } = await db.query("SELECT inspection_exempt, inspection_exempt_by, inspection_exempt_at FROM rental_cars WHERE id=$1", [fleetId]);
    check("the grant records who gave it and when", grantRow.inspection_exempt === true && grantRow.inspection_exempt_by === FIXTURES.admin.id && grantRow.inspection_exempt_at != null, JSON.stringify(grantRow));

    const noReg = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: null, status: "listed" });
    check("an exempt car with no registration is still refused, for registration and not inspection", noReg.status === 409
      && (noReg.json?.problems ?? []).some((p) => /Registration/.test(p))
      && !(noReg.json?.problems ?? []).some((p) => /inspection/i.test(p)), JSON.stringify(noReg.json?.problems));
    const noIns = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, insuranceExpires: null, status: "listed" });
    check("an exempt car with no insurance is still refused, for insurance and not inspection", noIns.status === 409
      && JSON.stringify(noIns.json?.problems) === JSON.stringify(["Insurance is missing or expired."]), JSON.stringify(noIns.json?.problems));

    const revoked = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, insuranceExpires: inAYear, inspectionExempt: false });
    const { rows: [revokeRow] } = await db.query("SELECT status, hidden_reason, inspection_exempt, inspection_exempt_by, inspection_exempt_at FROM rental_cars WHERE id=$1", [fleetId]);
    check("taking the grant away leaves the car needing its date again, and clears who and when", revoked.status === 200 && revokeRow.status === "hidden"
      && /inspection/i.test(revokeRow.hidden_reason ?? "") && revokeRow.inspection_exempt === false && revokeRow.inspection_exempt_by == null && revokeRow.inspection_exempt_at == null, JSON.stringify(revokeRow));

    const listed = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, {
      vin: "1HGCM82633A004352", photos: fleetPhotos, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup, inspectionExempt: true, status: "listed",
    });
    check("otherwise-qualified exempt company car lists with no inspection date", listed.status === 200 && listed.json?.status === "listed" && listed.json?.inspectionExpires == null && listed.json?.inspectionExempt === true, JSON.stringify(listed.json?.problems ?? listed.json?.status));
    const unrelated = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { color: "Silver" });
    check("an unrelated edit leaves the grant alone", unrelated.status === 200 && unrelated.json?.inspectionExempt === true && unrelated.json?.status === "listed", JSON.stringify(unrelated.json?.status));

    const adminCars = await admin.req("GET", "/api/admin/rental/cars");
    const adminFleet = (adminCars.json ?? []).find((c) => c.id === fleetId);
    check("admin listAll problems empty for listed fleet without inspection", adminFleet && (adminFleet.problems ?? []).length === 0, JSON.stringify(adminFleet?.problems));
    check("admin row does not invent an inspection value", adminFleet?.inspectionExpires == null);

    const editReg = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: new Date(Date.now() - 60_000).toISOString() });
    check("edit that lapses registration hides a listed fleet car", editReg.status === 200 && editReg.json?.status === "hidden" && /Registration/.test(editReg.json?.hiddenReason ?? ""), JSON.stringify({ s: editReg.json?.status, r: editReg.json?.hiddenReason }));
    const restore = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });
    check("restoring registration re-lists without writing inspection", restore.status === 200 && restore.json?.status === "listed" && restore.json?.inspectionExpires == null, JSON.stringify(restore.json?.problems ?? restore.json?.status));

    section("2. Old private car: age alone does not block; inspection mandatory");
    await owner.req("POST", "/api/auth/signup", { email, password: "Str0ng!Pass123", firstName: "Pat", lastName: "Private", phone: "2405551146", termsAccepted: true, privacyAccepted: true });
    const { rows: [ownerUser] } = await db.query("SELECT id FROM users WHERE email=$1", [email]);
    ids.push(ownerUser.id);
    await admin.req("POST", `/api/admin/users/${ownerUser.id}/approve`, {});
    await owner.login(email, "Str0ng!Pass123");
    const ownerPhotos = [await upload(owner), await upload(owner), await upload(owner), await upload(owner)];
    const papers = {
      registrationDocUrl: await upload(owner, true), insuranceDocUrl: await upload(owner),
      inspectionDocUrl: await upload(owner, true), ownershipDocUrl: await upload(owner, true),
    };
    check("generated private papers uploaded", Object.values(papers).every(Boolean) && ownerPhotos.every(Boolean));

    const oldYear = 2005;
    const privateMade = await owner.req("POST", "/api/rent/my-cars", {
      make: "TESTPrivate", model: "Elder", year: oldYear, color: "Blue", seats: 5, licensePlate: "WO46P01",
      vin: "JH4KA8260MC000001", dailyPrice: 55, deposit: 200, milesPerDay: 100, photos: ownerPhotos, ...papers,
      inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup,
    });
    const privateId = privateMade.json?.id; carIds.push(privateId);
    check("old private car accepted (pre-1990/12yr input path open for private)", privateMade.status === 200 && privateMade.json?.ownerKind === "private" && privateMade.json?.year === oldYear, JSON.stringify(privateMade.json?.message ?? privateMade.json));

    await owner.req("PUT", "/api/rent/owner-payout", { payoutMethod: "zelle", payoutDetails: email });
    const pendingList = await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });
    check("pending review still blocks listing", pendingList.status === 409 && (pendingList.json?.problems ?? []).some((p) => /has not checked the papers/.test(p)), JSON.stringify(pendingList.json?.problems));
    check("admin approves private papers", (await admin.req("POST", `/api/admin/rental/cars/${privateId}/review`, { decision: "approve" })).json?.reviewStatus === "approved");
    const privateListed = await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });
    check("old private with valid inspection lists with no age problem", privateListed.status === 200 && privateListed.json?.status === "listed"
      && !(privateListed.json?.problems ?? []).some((p) => /model years/.test(p)), JSON.stringify(privateListed.json?.problems ?? privateListed.json?.status));

    const ownerCars = await owner.req("GET", "/api/rent/my-cars");
    const ownerRow = (ownerCars.json?.cars ?? []).find((c) => c.id === privateId);
    check("owner list problems empty for old approved car with inspection", ownerRow && (ownerRow.problems ?? []).length === 0, JSON.stringify(ownerRow?.problems));

    await db.query("UPDATE rental_cars SET inspection_expires = NULL, status = 'hidden' WHERE id=$1", [privateId]);
    const listNoInsp = await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });
    check("private missing inspection is blocked at any age", listNoInsp.status === 409 && (listNoInsp.json?.problems ?? []).some((p) => /inspection is missing or expired/.test(p)), JSON.stringify(listNoInsp.json?.problems));
    await db.query("UPDATE rental_cars SET inspection_expires = $2, review_status = 'approved' WHERE id=$1", [privateId, inAYear]);
    check("restored inspection re-lists", (await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" })).json?.status === "listed");

    const pre1990 = await owner.req("POST", "/api/rent/my-cars", {
      make: "TESTClassic", model: "Vintage", year: 1988, color: "Red", seats: 4, licensePlate: "WO46P88",
      vin: "1G1YY22P545100001", dailyPrice: 40, deposit: 150, photos: ownerPhotos, ...papers,
      inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup,
    });
    if (pre1990.status === 200) carIds.push(pre1990.json.id);
    check("14. private pre-1990 year accepted at input (not back-door age block)", pre1990.status === 200 && pre1990.json?.year === 1988, JSON.stringify(pre1990.json));

    section("3. Guest public list + signed-in listAvailable; private data stays private");
    const from = inDays(4), to = inDays(5);
    const guest = new Session(base);
    const guestList = await guest.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const guestFleet = (guestList.json ?? []).find((c) => c.id === fleetId);
    const guestPrivate = (guestList.json ?? []).find((c) => c.id === privateId);
    check("guest public list shows fleet without inspection and old private with inspection", guestList.status === 200 && !!guestFleet && !!guestPrivate, JSON.stringify({ status: guestList.status, fleet: !!guestFleet, private: !!guestPrivate, n: (guestList.json ?? []).length }));
    check("guest public car view has no VIN/plate/inspection/registration fields", guestFleet && !("vin" in guestFleet) && !("licensePlate" in guestFleet) && !("inspectionExpires" in guestFleet) && !("registrationExpires" in guestFleet), JSON.stringify(Object.keys(guestFleet ?? {})));
    // No GET /api/rent/cars/:id — single public view is the list card (RentPage button-rent-car-*). Closest service: listAvailable + getListed via quote.
    const signedList = await seededRenter.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    check("signed-in listAvailable also shows both qualified cars", !!(signedList.json ?? []).find((c) => c.id === fleetId) && !!(signedList.json ?? []).find((c) => c.id === privateId));

    await db.query("UPDATE rental_cars SET insurance_expires = NOW() - interval '1 minute' WHERE id=$1", [fleetId]);
    const afterLapse = await guest.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    check("fleet with lapsed insurance disappears from public list even without inspection rule", !(afterLapse.json ?? []).some((c) => c.id === fleetId));
    await db.query("UPDATE rental_cars SET insurance_expires = $2, status = 'listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { insuranceExpires: inAYear, status: "listed" });

    section("4. First-time fictitious renter: blank licence + missing photo exact 400s; then valid path");
    // Gate 1 cure: NEVER use FIXTURES.rider — harness seeds rental_renters with licence+photo.
    await firstRenter.req("POST", "/api/auth/signup", {
      email: renterEmail, password: "Str0ng!Pass123", firstName: "Kim", lastName: "Firstime",
      phone: "2405551147", termsAccepted: true, privacyAccepted: true,
    });
    const { rows: [freshUser] } = await db.query("SELECT id FROM users WHERE email=$1", [renterEmail]);
    ids.push(freshUser.id);
    await admin.req("POST", `/api/admin/users/${freshUser.id}/approve`, {});
    await firstRenter.login(renterEmail, "Str0ng!Pass123");
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_wo11346_r', stripe_payment_method_id='pm_e2e_wo11346_r' WHERE id=$1", [freshUser.id]);
    const { rows: [renterRow] } = await db.query("SELECT user_id FROM rental_renters WHERE user_id=$1", [freshUser.id]);
    check("first-time fictitious renter has no stored licence/photo row", !renterRow);

    const guestBook = await rentBookWithConsent(guest, { carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "W046RNT1" });
    check("unsigned booking is refused with exact 401", guestBook.status === 401, `${guestBook.status} ${guestBook.json?.message ?? ""}`);

    const quote = await firstRenter.req("POST", "/api/rent/quote", { carId: fleetId, startsAt: from, endsAt: to });
    // 1 day at $49.50; deposit $250.00 — deposit rules unchanged (DEPOSIT_MIN/MAX/DEFAULT)
    check("quote prices to the cent from the car (rentalTotal 49.5, deposit 250)", quote.status === 200 && quote.json?.quote?.days === 1 && quote.json?.quote?.rentalTotal === 49.5 && quote.json?.quote?.deposit === 250, JSON.stringify(quote.json?.quote ?? quote.json));
    check("getListed path open for qualified fleet (quote available)", quote.json?.available === true, JSON.stringify(quote.json));

    const blankLic = await rentBookWithConsent(firstRenter, {
      carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "",
      licenceImageUrl: await upload(firstRenter),
      dateOfBirth: yearsAgo(36), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-01-15",
    });
    check("blank licence number refused with exact 400", blankLic.status === 400 && /licence number/i.test(blankLic.json?.message ?? ""), `${blankLic.status} ${blankLic.json?.message}`);

    const noPhoto = await rentBookWithConsent(firstRenter, {
      carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "W046RNT1",
      dateOfBirth: yearsAgo(36), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-01-15",
    });
    check("missing licence photo refused with exact 400", noPhoto.status === 400 && /licence photo/i.test(noPhoto.json?.message ?? ""), `${noPhoto.status} ${noPhoto.json?.message}`);

    const licence = await upload(firstRenter);
    const booked = await rentBookWithConsent(firstRenter, {
      carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "W046RNT1", licenceImageUrl: licence,
      dateOfBirth: yearsAgo(36), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-01-15", rentalTotal: 1,
    });
    check("valid fictitious licence number+photo+dates accepted; server price; paymentStatus none", booked.status === 200 && booked.json?.status === "requested" && booked.json?.rentalTotal === "49.50" && booked.json?.deposit === "250.00" && booked.json?.paymentStatus === "none" && booked.json?.licenceNumber === "W046RNT1", JSON.stringify(booked.json?.message ?? { t: booked.json?.rentalTotal, d: booked.json?.deposit, p: booked.json?.paymentStatus, n: booked.json?.licenceNumber }));
    const bookingId = booked.json?.id;

    section("5. Confirm / overlap 409 / uncleared / lapsed confirm+collect / settlement to the cent");
    await admin.req("POST", `/api/admin/rental/renters/${freshUser.id}/record`, { result: "cleared" });
    const confirmed = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/confirm`);
    check("fleet without inspection can be confirmed", confirmed.status === 200 && confirmed.json?.status === "confirmed", JSON.stringify(confirmed.json?.message ?? confirmed.json?.status));

    const gone = await guest.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    check("confirmed fleet is not offered for overlapping dates (listAvailable overlap)", !(gone.json ?? []).some((c) => c.id === fleetId));
    const later = await guest.req("GET", `/api/rent/cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(21))}`);
    check("same fleet is offered for non-overlapping dates", (later.json ?? []).some((c) => c.id === fleetId));

    // Overlapping request against a holding booking — exact 409 (not list-only).
    const overlapLic = await upload(seededRenter);
    const overlapAsk = await rentBookWithConsent(seededRenter, {
      carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "M123456789", licenceImageUrl: overlapLic,
    });
    check("overlapping booking request refused with exact 409", overlapAsk.status === 409 && /already booked/i.test(overlapAsk.json?.message ?? ""), `${overlapAsk.status} ${overlapAsk.json?.message}`);

    const handPhotos = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];

    // Uncleared driving record stops hand-over (collect), not merely confirm.
    await db.query("UPDATE rental_renters SET record_status='pending', record_checked_at=NULL, record_note=NULL WHERE user_id=$1", [freshUser.id]);
    const unclearedHand = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("uncleared driving record stops hand-over with exact 409", unclearedHand.status === 409 && /not currently cleared/i.test(unclearedHand.json?.message ?? ""), `${unclearedHand.status} ${unclearedHand.json?.message}`);
    await admin.req("POST", `/api/admin/rental/renters/${freshUser.id}/record`, { result: "cleared" });

    // Lapsed hard document refused at collect (car already confirmed).
    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute' WHERE id=$1", [fleetId]);
    const lapseAtCollect = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("lapsed fleet registration refused at collect with exact 409", lapseAtCollect.status === 409 && /Registration/i.test(lapseAtCollect.json?.message ?? ""), `${lapseAtCollect.status} ${lapseAtCollect.json?.message}`);
    await db.query("UPDATE rental_cars SET registration_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);

    const collect = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("collect hits Stripe boundary with exact 402 and does not hand over", collect.status === 402 && /could not be charged/i.test(collect.json?.message ?? ""), `${collect.status} ${collect.json?.message ?? collect.json?.paymentStatus}`);
    const { rows: [payRow] } = await db.query("SELECT payment_status, charge_intent_id, status FROM rental_bookings WHERE id=$1", [bookingId]);
    check("no successful charge intent; booking stays confirmed", payRow.status === "confirmed" && payRow.payment_status !== "charged" && !payRow.charge_intent_id, JSON.stringify(payRow));

    // Return/settlement stand-in (Stripe unreachable — same pattern as journey 30).
    // 150 miles on 150 allowed → 0 extra; 150 min late → 3 hours × $15 = $45;
    // deposit $250 → fromDeposit $45, released $205, beyond $0.
    await db.query(`UPDATE rental_bookings SET status='collected', collected_at=NOW() - interval '50 hours', collect_odometer=10000, collect_photos=$2::jsonb,
      charge_intent_id='pi_e2e_wo11346', deposit_intent_id='pi_e2e_wo11346_dep', payment_status='charged', payment_error=NULL,
      starts_at=NOW() - interval '50 hours', ends_at=NOW() - interval '150 minutes' WHERE id=$1`, [bookingId, JSON.stringify(handPhotos)]);
    const returned = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/return`, {
      odometer: 10150, photos: handPhotos, damageAmount: 0,
    });
    const s = returned.json?.settlement ?? {};
    check("return settlement to the cent: 0 extra miles, 3 late × $15 = $45, fromDeposit $45, released $205, beyond $0",
      returned.status === 200
      && s.extraMiles === 0 && s.extraMilesCharge === 0
      && s.lateHours === 3 && s.lateCharge === 45
      && s.extrasTotal === 45 && s.fromDeposit === 45
      && s.depositReleased === 205 && s.beyondDeposit === 0,
      JSON.stringify(s));
    check("return exact status returned + paymentStatus failed (Stripe unreachable)",
      returned.json?.status === "returned" && returned.json?.paymentStatus === "failed" && /Settlement failed/i.test(returned.json?.paymentError ?? ""),
      JSON.stringify({ st: returned.json?.status, ps: returned.json?.paymentStatus, e: returned.json?.paymentError }));
    check("ops paged for settlement failure", await logShows(/Rental settlement FAILED/));
    const settle = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/settle`);
    check("settle retry stays returned + failed, invents no charge",
      settle.status === 200 && settle.json?.status === "returned" && settle.json?.paymentStatus === "failed",
      JSON.stringify({ s: settle.status, st: settle.json?.status, ps: settle.json?.paymentStatus }));

    // Lapsed hard document refused at confirm (fresh requested booking).
    const from2 = inDays(10), to2 = inDays(11);
    const licence2 = await upload(firstRenter);
    const askConfirm = await rentBookWithConsent(firstRenter, {
      carId: fleetId, startsAt: from2, endsAt: to2, licenceNumber: "W046RNT1", licenceImageUrl: licence2,
    });
    check("fresh fleet booking taken while documents current", askConfirm.status === 200 && askConfirm.json?.status === "requested", `${askConfirm.status} ${askConfirm.json?.message}`);
    const confirmBid = askConfirm.json?.id;
    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [fleetId]);
    const confirmLapsed = await admin.req("POST", `/api/admin/rental/bookings/${confirmBid}/confirm`);
    check("lapsed fleet registration refused at confirm with exact 409", confirmLapsed.status === 409 && /Registration/i.test(confirmLapsed.json?.message ?? ""), `${confirmLapsed.status} ${confirmLapsed.json?.message}`);
    await db.query("UPDATE rental_cars SET registration_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });
    const confirmOk = await admin.req("POST", `/api/admin/rental/bookings/${confirmBid}/confirm`);
    check("restored fleet confirms after lapsed-registration refusal", confirmOk.status === 200 && confirmOk.json?.status === "confirmed", `${confirmOk.status} ${confirmOk.json?.message}`);
    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute' WHERE id=$1", [fleetId]);
    const collectLapsedAgain = await admin.req("POST", `/api/admin/rental/bookings/${confirmBid}/collect`, { odometer: 12000, photos: handPhotos });
    check("lapsed fleet registration refused at collect on second booking with exact 409", collectLapsedAgain.status === 409 && /Registration/i.test(collectLapsedAgain.json?.message ?? ""), `${collectLapsedAgain.status} ${collectLapsedAgain.json?.message}`);
    await db.query("UPDATE rental_cars SET registration_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });
    const declinedSecond = await admin.req("POST", `/api/admin/rental/bookings/${confirmBid}/decline`, { reason: "WO11346 cleanup after lapsed-doc proof" });
    check("decline clears the second fleet booking after lapsed-doc collect refuse", declinedSecond.status === 200 && declinedSecond.json?.status === "declined", `${declinedSecond.status} ${declinedSecond.json?.message}`);

    // getListed / booking door still refuses a lapsed fleet (exact 404 from getListedCar).
    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [fleetId]);
    const askLapsed = await rentBookWithConsent(firstRenter, {
      carId: fleetId, startsAt: inDays(14), endsAt: inDays(15), licenceNumber: "W046RNT1", licenceImageUrl: licence2,
    });
    check("lapsed fleet registration refuses booking/getListed with exact 404", askLapsed.status === 404 && /not available/i.test(askLapsed.json?.message ?? ""), `${askLapsed.status} ${askLapsed.json?.message}`);
    await db.query("UPDATE rental_cars SET registration_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });

    section("5b. Private booking / owner confirm / collect; lapsed inspection at confirm+collect");
    const privFrom = inDays(12), privTo = inDays(13);
    const privBook = await rentBookWithConsent(firstRenter, {
      carId: privateId, startsAt: privFrom, endsAt: privTo, licenceNumber: "W046RNT1", licenceImageUrl: licence2, rentalTotal: 1,
    });
    check("private car books at server price to the cent ($55.00 / deposit $200.00)", privBook.status === 200 && privBook.json?.rentalTotal === "55.00" && privBook.json?.deposit === "200.00" && privBook.json?.paymentStatus === "none", JSON.stringify(privBook.json?.message ?? { t: privBook.json?.rentalTotal, d: privBook.json?.deposit }));
    const privBid = privBook.json?.id;

    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [privateId]);
    const privConfirmLapsed = await owner.req("POST", `/api/rent/my-cars/bookings/${privBid}/confirm`);
    check("private lapsed inspection refused at owner confirm with exact 409", privConfirmLapsed.status === 409 && /inspection/i.test(privConfirmLapsed.json?.message ?? ""), `${privConfirmLapsed.status} ${privConfirmLapsed.json?.message}`);
    await db.query("UPDATE rental_cars SET inspection_expires = $2, status='listed', review_status='approved' WHERE id=$1", [privateId, inAYear]);
    await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });

    const ownerConfirm = await owner.req("POST", `/api/rent/my-cars/bookings/${privBid}/confirm`);
    check("private owner confirm path works without inspection invent", ownerConfirm.status === 200 && ownerConfirm.json?.status === "confirmed", JSON.stringify(ownerConfirm.json?.message ?? ownerConfirm.json?.status));

    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute' WHERE id=$1", [privateId]);
    const ownerHand = [await upload(owner), await upload(owner), await upload(owner), await upload(owner)];
    const privCollectLapsed = await owner.req("POST", `/api/rent/my-cars/bookings/${privBid}/collect`, { odometer: 50000, photos: ownerHand });
    check("private lapsed inspection refused at owner collect with exact 409", privCollectLapsed.status === 409 && /inspection/i.test(privCollectLapsed.json?.message ?? ""), `${privCollectLapsed.status} ${privCollectLapsed.json?.message}`);
    await db.query("UPDATE rental_cars SET inspection_expires = $2, status='listed', review_status='approved' WHERE id=$1", [privateId, inAYear]);
    await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });

    const ownerCollect = await owner.req("POST", `/api/rent/my-cars/bookings/${privBid}/collect`, { odometer: 50000, photos: ownerHand });
    check("private collect hits Stripe boundary with exact 402", ownerCollect.status === 402 && /could not be charged/i.test(ownerCollect.json?.message ?? ""), `${ownerCollect.status} ${ownerCollect.json?.message ?? ownerCollect.json?.paymentStatus}`);
    // Owner decline is requests-only; desk decline of a confirmed rental (code review 2026-10-06).
    const privCancel = await admin.req("POST", `/api/admin/rental/bookings/${privBid}/decline`, { reason: "WO11346 private cleanup" });
    check("admin decline clears confirmed private booking after failed collect", privCancel.status === 200 && privCancel.json?.status === "declined", `${privCancel.status} ${privCancel.json?.message}`);

    // getListed still refuses private with lapsed inspection (exact 404).
    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [privateId]);
    const askPriv = await rentBookWithConsent(firstRenter, {
      carId: privateId, startsAt: inDays(16), endsAt: inDays(17), licenceNumber: "W046RNT1", licenceImageUrl: licence2,
    });
    check("private lapsed inspection refuses public booking/getListed with exact 404", askPriv.status === 404 && /not available/i.test(askPriv.json?.message ?? ""), `${askPriv.status} ${askPriv.json?.message}`);
    await db.query("UPDATE rental_cars SET inspection_expires = $2, status='listed', review_status='approved' WHERE id=$1", [privateId, inAYear]);
    await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });

    section("6. Dedicated fictitious driver: request/assign/handover unconditional + real active take-back");
    await fleetDriver.req("POST", "/api/auth/signup", {
      email: driverEmail, password: "Str0ng!Pass123", firstName: "Dee", lastName: "Fleetdrv",
      phone: "2405551148", termsAccepted: true, privacyAccepted: true, wantsToDrive: true,
    });
    const { rows: [drvUser] } = await db.query("SELECT id FROM users WHERE email=$1", [driverEmail]);
    ids.push(drvUser.id);
    await admin.req("POST", `/api/admin/users/${drvUser.id}/approve`, {});
    await fleetDriver.login(driverEmail, "Str0ng!Pass123");
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_wo11346_d', stripe_payment_method_id='pm_e2e_wo11346_d' WHERE id=$1", [drvUser.id]);
    const drvLicence = await upload(fleetDriver);
    const licenceSave = await fleetDriver.req("PUT", "/api/driver/profile", { licenseImageUrl: drvLicence, licenseNumber: "W046DRV1" });
    check("dedicated fictitious driver saved licence photo", licenceSave.status === 200, `${licenceSave.status} ${licenceSave.json?.message}`);

    const driverOffer = await fleetDriver.req("GET", `/api/driver/fleet-cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(34))}`);
    check("fleet without inspection is offered to dedicated driver when listed with weekly rent", (driverOffer.json?.cars ?? []).some((c) => c.id === fleetId), JSON.stringify((driverOffer.json?.cars ?? []).map((c) => c.id)));
    check("private car is never a driver car", !(driverOffer.json?.cars ?? []).some((c) => c.id === privateId));

    await db.query("UPDATE rental_cars SET insurance_expires = NOW() - interval '1 minute' WHERE id=$1", [fleetId]);
    const offerLapsed = await fleetDriver.req("GET", `/api/driver/fleet-cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(34))}`);
    check("fleet with lapsed insurance is not offered to drivers", !(offerLapsed.json?.cars ?? []).some((c) => c.id === fleetId));
    await db.query("UPDATE rental_cars SET insurance_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { insuranceExpires: inAYear, status: "listed" });

    const drvAsk = await fleetDriver.req("POST", "/api/driver/fleet-car/request", { carId: fleetId, startsAt: inDays(25), weeks: 1, weeklyRent: 1, paymentConsent: driverRentPaymentConsent(200, 1) });
    check("dedicated driver request for fleet without inspection taken; nothing charged",
      drvAsk.status === 200 && drvAsk.json?.status === "requested" && drvAsk.json?.weeklyRent === "200.00" && drvAsk.json?.paymentStatus === "none",
      JSON.stringify(drvAsk.json?.message ?? drvAsk.json));
    const aId = drvAsk.json?.id;
    const assigned = await admin.req("POST", `/api/admin/rental/assignments/${aId}/assign`);
    check("admin assigns fleet without inspection to dedicated driver", assigned.status === 200 && assigned.json?.status === "assigned", JSON.stringify(assigned.json?.message ?? assigned.json?.status));
    const handPhotos2 = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
    const hand = await admin.req("POST", `/api/admin/rental/assignments/${aId}/handover`, { odometer: 20000, photos: handPhotos2 });
    check("driver handover hits Stripe boundary with exact 402 and does not give the car",
      hand.status === 402 && /first week's rent could not be charged/i.test(hand.json?.message ?? ""),
      `${hand.status} ${hand.json?.message ?? hand.json?.status}`);
    const { rows: [afterHand] } = await db.query("SELECT status, vehicle_id FROM driver_car_assignments WHERE id=$1", [aId]);
    check("after failed hand-over assignment stays assigned with no vehicle", afterHand.status === "assigned" && !afterHand.vehicle_id, JSON.stringify(afterHand));

    const tookAssigned = await admin.req("POST", `/api/admin/rental/assignments/${aId}/takeback`, { odometer: 20000, photos: handPhotos2 });
    check("takeback of assigned (not active) names the gate with exact 409", tookAssigned.status === 409 && /only a car a driver has/i.test(tookAssigned.json?.message ?? ""), `${tookAssigned.status} ${tookAssigned.json?.message}`);

    // Plant active stand-in (Stripe unreachable) — same pattern as journey 31 — then real take-back.
    const { rows: [prof] } = await db.query("SELECT id FROM driver_profiles WHERE user_id=$1", [drvUser.id]);
    const { rows: [veh] } = await db.query(
      `INSERT INTO vehicles (driver_profile_id, make, model, year, color, license_plate, vehicle_type, rental_car_id)
       VALUES ($1,'TESTFleet','Cursor',$2,'Silver','WO46F01','standard',$3) RETURNING id`,
      [prof.id, new Date().getUTCFullYear() - 2, fleetId],
    );
    await db.query(
      `UPDATE driver_car_assignments SET status='active', vehicle_id=$2, collected_at=NOW(), collect_odometer=20000,
       paid_through=NOW() + interval '7 days', payment_status='paid', payment_error=NULL WHERE id=$1`,
      [aId, veh.id],
    );
    await db.query(`UPDATE driver_rent_charges SET status='paid', stripe_payment_intent_id='pi_e2e_wo11346_w1' WHERE assignment_id=$1`, [aId]).catch(() => {});
    const tookActive = await admin.req("POST", `/api/admin/rental/assignments/${aId}/takeback`, { odometer: 20100, photos: handPhotos2 });
    check("real active take-back ends the assignment", tookActive.status === 200 && tookActive.json?.status === "ended", JSON.stringify(tookActive.json?.message ?? tookActive.json?.status));
    const { rows: [vehGone] } = await db.query("SELECT count(*)::int AS n FROM vehicles WHERE id=$1", [veh.id]);
    check("active take-back removes the driver's vehicle copy", vehGone.n === 0, JSON.stringify(vehGone));

    section("7. Sweep hide + expired-fleet-inspection leave-listed + per-car warnings:true");
    await db.query("UPDATE rental_cars SET inspection_expires = NULL, status = 'listed' WHERE id=$1", [fleetId]);
    await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetAfter] } = await db.query("SELECT status, hidden_reason, inspection_expires FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep leaves fleet listed when only inspection is missing", fleetAfter.status === "listed" && fleetAfter.inspection_expires == null, JSON.stringify(fleetAfter));

    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [fleetId]);
    const sweepExpired = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetExp] } = await db.query("SELECT status, hidden_reason, inspection_expires FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep leaves fleet listed when inspection is expired (not a hide reason)", sweepExpired.status === 200 && fleetExp.status === "listed" && !(fleetExp.hidden_reason ?? "").match(/inspection/i), JSON.stringify(fleetExp));

    // The other side of the ruling: a company car WITHOUT the grant is hidden by the sweep the hour its inspection lapses.
    await db.query("UPDATE rental_cars SET inspection_exempt = FALSE, inspection_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [fleetId]);
    const sweepNoGrant = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetNoGrant] } = await db.query("SELECT status, hidden_reason FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep hides a company car without the grant when its inspection has lapsed", sweepNoGrant.status === 200 && fleetNoGrant.status === "hidden" && /inspection/i.test(fleetNoGrant.hidden_reason ?? ""), JSON.stringify(fleetNoGrant));
    const regrant = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { inspectionExempt: true, status: "listed" });
    check("granting the exemption again re-lists it with the lapsed date left as it was", regrant.status === 200 && regrant.json?.status === "listed" && regrant.json?.inspectionExempt === true, JSON.stringify(regrant.json?.problems ?? regrant.json?.status));

    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [fleetId]);
    const sweep2 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetHid] } = await db.query("SELECT status, hidden_reason FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep hides fleet for lapsed registration with correct reason", sweep2.status === 200 && fleetHid.status === "hidden" && /Registration/.test(fleetHid.hidden_reason ?? ""), JSON.stringify(fleetHid));
    await db.query("UPDATE rental_cars SET registration_expires = $2, inspection_expires = NULL WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });

    await db.query("UPDATE rental_cars SET inspection_expires = $2, status = 'listed', review_status = 'approved' WHERE id=$1", [privateId, inAYear]);
    const sweep3 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [privOk] } = await db.query("SELECT status FROM rental_cars WHERE id=$1", [privateId]);
    check("sweep keeps old private with valid inspection listed", sweep3.status === 200 && privOk.status === "listed", JSON.stringify(privOk));

    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [privateId]);
    const sweep4 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [privHid] } = await db.query("SELECT status, hidden_reason FROM rental_cars WHERE id=$1", [privateId]);
    check("sweep hides private for lapsed inspection", sweep4.status === 200 && privHid.status === "hidden" && /inspection/i.test(privHid.hidden_reason ?? ""), JSON.stringify(privHid));

    // warnings:true — per plate: fleet registration warns, fleet inspection must NOT; private inspection warns.
    const warnAt = new Date(Date.now() + 30 * 86400_000);
    const farAway = new Date(Date.now() + 120 * 86400_000);
    await db.query(
      "UPDATE rental_cars SET registration_expires = $2, insurance_expires = $3, inspection_expires = $2, status = 'listed' WHERE id=$1",
      [fleetId, warnAt.toISOString(), farAway.toISOString()],
    );
    await db.query(
      "UPDATE rental_cars SET registration_expires = $3, insurance_expires = $3, inspection_expires = $2, status = 'listed', review_status = 'approved' WHERE id=$1",
      [privateId, warnAt.toISOString(), farAway.toISOString()],
    );
    const logBeforeWarn = serverLog(server);
    const warnSweep = await admin.req("POST", "/api/admin/analytics/rental-sweep", { warnings: true });
    check("warnings:true sweep runs and reports warned count", warnSweep.status === 200 && typeof warnSweep.json?.warned === "number" && warnSweep.json.warned >= 2, JSON.stringify(warnSweep.json));
    const warnAdded = async () => {
      for (let i = 0; i < 25; i++) {
        const added = serverLog(server).slice(logBeforeWarn.length);
        // The log is written a line at a time: wait for both cars' lines, not the first.
        if (/WO46F01[^\n]*Document: registration/.test(added) && /WO46P01[^\n]*Document: safety inspection/.test(added)) return added;
        await new Promise((r) => setTimeout(r, 200));
      }
      return serverLog(server).slice(logBeforeWarn.length);
    };
    const warnSlice = await warnAdded();
    check("fleet plate WO46F01 warns for registration (opsAlert one-line)", /WO46F01[^\n]*Document: registration/.test(warnSlice), warnSlice.slice(0, 400));
    check("fleet plate WO46F01 does NOT warn for safety inspection", !/WO46F01[^\n]*Document: safety inspection/.test(warnSlice), warnSlice.slice(0, 400));
    check("private plate WO46P01 warns for safety inspection", /WO46P01[^\n]*Document: safety inspection/.test(warnSlice), warnSlice.slice(0, 400));
    await db.query("UPDATE rental_cars SET inspection_expires = $2, registration_expires = $3, insurance_expires = $3, status = 'hidden', review_status = 'approved' WHERE id=$1", [privateId, inAYear, inAYear]);
    await db.query("UPDATE rental_cars SET inspection_expires = NULL, registration_expires = $2, insurance_expires = $2, status = 'listed' WHERE id=$1", [fleetId, inAYear]);

    section("8. Refusals and neighbours: spoofed ownership, no fake inspection write");
    const spoof = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Spoof", model: "Kind", year: 2020, color: "Green", licensePlate: "WO46S01", dailyPrice: 40,
      ownerKind: "private", ownerUserId: ownerUser.id,
    });
    check("admin create still forces fleet ownership (spoof private ignored)", spoof.status === 200 && spoof.json?.ownerKind === "fleet", JSON.stringify(spoof.json?.ownerKind));
    carIds.push(spoof.json?.id);
    const { rows: [spoofRow] } = await db.query("SELECT owner_kind, inspection_expires FROM rental_cars WHERE id=$1", [spoof.json?.id]);
    check("spoofed create did not write a fake inspection date", spoofRow.inspection_expires == null, JSON.stringify(spoofRow));

    const ownerSpoofFleet = await owner.req("POST", "/api/rent/my-cars", {
      make: "Spoof", model: "Fleet", year: 2020, color: "Black", licensePlate: "WO46S02", vin: "1HGCM82633A004399",
      dailyPrice: 40, deposit: 100, photos: ownerPhotos, ...papers,
      inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup,
      ownerKind: "fleet",
    });
    check("owner create forces private (spoof fleet ignored)", ownerSpoofFleet.status === 200 && ownerSpoofFleet.json?.ownerKind === "private", JSON.stringify(ownerSpoofFleet.json?.ownerKind));
    carIds.push(ownerSpoofFleet.json?.id);

    const ownerGrant = await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { inspectionExempt: true });
    check("an owner cannot exempt their own car from inspection", ownerGrant.status === 403, `${ownerGrant.status} ${ownerGrant.json?.message}`);
    const adminGrantPrivate = await admin.req("PATCH", `/api/admin/rental/cars/${privateId}`, { inspectionExempt: true });
    check("even an admin cannot exempt a private owner's car", adminGrantPrivate.status === 403, `${adminGrantPrivate.status} ${adminGrantPrivate.json?.message}`);
    const ownerCreateGrant = await owner.req("POST", "/api/rent/my-cars", {
      make: "Spoof", model: "Grant", year: 2020, color: "Black", licensePlate: "WO46S03", dailyPrice: 40, inspectionExempt: true,
    });
    check("an owner cannot list a new car with the exemption set", ownerCreateGrant.status === 403, `${ownerCreateGrant.status} ${ownerCreateGrant.json?.message}`);
    const { rows: [privGrantRow] } = await db.query("SELECT inspection_exempt FROM rental_cars WHERE id=$1", [privateId]);
    check("the private car holds no exemption after both refusals", privGrantRow.inspection_exempt === false, JSON.stringify(privGrantRow));
    const createExempt = await admin.req("POST", "/api/admin/rental/cars", {
      make: "TESTFleet", model: "Granted", year: 2023, color: "Blue", licensePlate: "WO46G01", dailyPrice: 45, inspectionExempt: true,
    });
    carIds.push(createExempt.json?.id);
    const { rows: [createRow] } = await db.query("SELECT inspection_exempt, inspection_exempt_by FROM rental_cars WHERE id=$1", [createExempt.json?.id]);
    check("an admin may grant the exemption when adding a company car, recorded with who", createExempt.status === 200 && createRow.inspection_exempt === true && createRow.inspection_exempt_by === FIXTURES.admin.id, JSON.stringify(createRow));

    const tooOldYear = new Date().getUTCFullYear() - 13;
    const aged = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Old", model: "Fleet", year: tooOldYear, color: "Grey", licensePlate: "WO46OLD", vin: "2T1BURHE5JC000099",
      dailyPrice: 40, deposit: 100, photos: fleetPhotos, inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup,
    });
    carIds.push(aged.json?.id);
    const ageList = await admin.req("PATCH", `/api/admin/rental/cars/${aged.json?.id}`, { status: "listed" });
    check("fleet age limit unchanged — too-old fleet cannot list", ageList.status === 409 && (ageList.json?.problems ?? []).some((p) => /model years/.test(p)), JSON.stringify(ageList.json?.problems));

    section("9. Layout/button proof limit (named)");
    // Journey harness has no Playwright. Layout (/rent guest+signed-in) and every-button
    // (button-rent-*) live in npm run test:layout / test:buttons via Journey Tests workflow.
    const cfg = await firstRenter.req("GET", "/api/payment/config");
    check("rentalEnabled exposed so Rent a car / admin Car rental buttons stay shown", cfg.json?.rentalEnabled === true, JSON.stringify(cfg.json?.rentalEnabled));
  } finally {
    await db.query("DELETE FROM driver_rent_charges WHERE assignment_id IN (SELECT id FROM driver_car_assignments WHERE car_id = ANY($1::varchar[]) OR driver_user_id = ANY($2::varchar[]))", [carIds.filter(Boolean), ids]).catch(() => {});
    await db.query("DELETE FROM driver_car_assignments WHERE car_id = ANY($1::varchar[]) OR driver_user_id = ANY($2::varchar[])", [carIds.filter(Boolean), ids]).catch(() => {});
    await db.query("DELETE FROM vehicles WHERE rental_car_id = ANY($1::varchar[])", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[]) OR renter_id = ANY($2::varchar[])", [carIds.filter(Boolean), ids]).catch(() => {});
    await db.query("DELETE FROM rental_renters WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM rental_owner_profiles WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM driver_profiles WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM users WHERE id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("UPDATE users SET stripe_customer_id=$2, stripe_payment_method_id=$3 WHERE id=$1", [FIXTURES.rider.id, cardBefore?.stripe_customer_id ?? null, cardBefore?.stripe_payment_method_id ?? null]).catch(() => {});
    await stopServer(server);
    await stub.close();
  }
}
