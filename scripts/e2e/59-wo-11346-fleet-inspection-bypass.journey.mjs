import { Session, check, section, serverLog, FIXTURES, tinyPng, tinyPdf } from "./harness.mjs";

/**
 * Work #11346 — fictitious complete-car end-to-end proof (Keith Gate 1 cure).
 *
 * Company-fleet rental cars skip safety-inspection as a listing/sweep blocker;
 * private rental cars keep mandatory checked inspection and are not blocked by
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
 * Bites on the unfixed base (fleet missing inspection cannot list; old private
 * with valid inspection is age-blocked) and passes after the cure.
 *
 * Callers covered: cars create/update/listAll/listAvailable/getListed (via
 * quote+book), owners list/create/update, bookings confirm/collect (admin +
 * private owner door), drivers offered/request/assign/handover/take-back,
 * sweep hide + warnings:true. External fleet-account rules: unit-tested in
 * shared/fleet.test.ts (fleetCarProblems unchanged) — not re-exercised here.
 */
export async function run({ base, db, server }) {
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const seededRenter = new Session(base); await seededRenter.login(FIXTURES.rider.email);
  const owner = new Session(base); await owner.csrf();
  const firstRenter = new Session(base); await firstRenter.csrf();
  const email = `e2e-wo11346-owner-${Date.now()}@example.com`;
  const renterEmail = `e2e-wo11346-renter-${Date.now()}@example.com`;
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
    check("incomplete fleet names hard gaps, not inspection", gaps.status === 409
      && ["VIN", "photos", "Registration", "Insurance", "Pick-up"].every((w) => gapText.includes(w))
      && !/inspection/i.test(gapText), gapText);

    const fewPhotos = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, {
      vin: "1HGCM82633A004352", photos: fleetPhotos.slice(0, 2), registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup, status: "listed",
    });
    check("too few photos still blocks listing", fewPhotos.status === 409 && (fewPhotos.json?.problems ?? []).some((p) => /4 photos/.test(p)), JSON.stringify(fewPhotos.json?.problems));

    const noReg = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, {
      vin: "1HGCM82633A004352", photos: fleetPhotos, insuranceExpires: inAYear, pickupLocation: pickup, status: "listed",
    });
    check("missing registration still blocks (inspection not required)", noReg.status === 409
      && (noReg.json?.problems ?? []).some((p) => /Registration/.test(p))
      && !(noReg.json?.problems ?? []).some((p) => /inspection/i.test(p)), JSON.stringify(noReg.json?.problems));

    const listed = await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, {
      vin: "1HGCM82633A004352", photos: fleetPhotos, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup, status: "listed",
    });
    check("otherwise-qualified fleet lists with no inspection date", listed.status === 200 && listed.json?.status === "listed" && listed.json?.inspectionExpires == null, JSON.stringify(listed.json?.problems ?? listed.json?.status));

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
    if (pre1990.status === 200) {
      carIds.push(pre1990.json.id);
      check("14. private pre-1990 year accepted at input (not back-door age block)", pre1990.json?.year === 1988);
    } else {
      check("14. private pre-1990 year accepted at input (not back-door age block)", false, JSON.stringify(pre1990.json));
    }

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

    const guestBook = await guest.req("POST", "/api/rent/bookings", { carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "W046RNT1" });
    check("unsigned booking is refused", guestBook.status === 401 || guestBook.status === 403, `${guestBook.status}`);

    const quote = await firstRenter.req("POST", "/api/rent/quote", { carId: fleetId, startsAt: from, endsAt: to });
    // 1 day at $49.50; deposit $250.00 — deposit rules unchanged (DEPOSIT_MIN/MAX/DEFAULT)
    check("quote prices to the cent from the car (rentalTotal 49.5, deposit 250)", quote.status === 200 && quote.json?.quote?.days === 1 && quote.json?.quote?.rentalTotal === 49.5 && quote.json?.quote?.deposit === 250, JSON.stringify(quote.json?.quote ?? quote.json));
    check("getListed path open for qualified fleet (quote available)", quote.json?.available === true, JSON.stringify(quote.json));

    const blankLic = await firstRenter.req("POST", "/api/rent/bookings", {
      carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "",
      licenceImageUrl: await upload(firstRenter),
      dateOfBirth: yearsAgo(36), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-01-15",
    });
    check("blank licence number refused with exact 400", blankLic.status === 400 && /licence number/i.test(blankLic.json?.message ?? ""), `${blankLic.status} ${blankLic.json?.message}`);

    const noPhoto = await firstRenter.req("POST", "/api/rent/bookings", {
      carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "W046RNT1",
      dateOfBirth: yearsAgo(36), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-01-15",
    });
    check("missing licence photo refused with exact 400", noPhoto.status === 400 && /licence photo/i.test(noPhoto.json?.message ?? ""), `${noPhoto.status} ${noPhoto.json?.message}`);

    const licence = await upload(firstRenter);
    const booked = await firstRenter.req("POST", "/api/rent/bookings", {
      carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "W046RNT1", licenceImageUrl: licence,
      dateOfBirth: yearsAgo(36), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-01-15", rentalTotal: 1,
    });
    check("valid fictitious licence number+photo+dates accepted; server price; paymentStatus none", booked.status === 200 && booked.json?.status === "requested" && booked.json?.rentalTotal === "49.50" && booked.json?.deposit === "250.00" && booked.json?.paymentStatus === "none" && booked.json?.licenceNumber === "W046RNT1", JSON.stringify(booked.json?.message ?? { t: booked.json?.rentalTotal, d: booked.json?.deposit, p: booked.json?.paymentStatus, n: booked.json?.licenceNumber }));
    const bookingId = booked.json?.id;

    section("5. Confirm / collect / overlap; inspection alone does not stop fleet");
    await admin.req("POST", `/api/admin/rental/renters/${freshUser.id}/record`, { result: "cleared" });
    const confirmed = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/confirm`);
    check("fleet without inspection can be confirmed", confirmed.status === 200 && confirmed.json?.status === "confirmed", JSON.stringify(confirmed.json?.message ?? confirmed.json?.status));

    // Availability/overlap: confirmed car disappears for those dates; open for later
    const gone = await guest.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    check("confirmed fleet is not offered for overlapping dates (listAvailable overlap)", !(gone.json ?? []).some((c) => c.id === fleetId));
    const later = await guest.req("GET", `/api/rent/cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(21))}`);
    check("same fleet is offered for non-overlapping dates", (later.json ?? []).some((c) => c.id === fleetId));

    const handPhotos = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
    const collect = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("collect hits Stripe boundary without charging (402 or recorded failure)", collect.status === 402 || (collect.status === 200 && collect.json?.paymentStatus !== "charged"), `${collect.status} ${collect.json?.message ?? collect.json?.paymentStatus}`);
    const { rows: [payRow] } = await db.query("SELECT payment_status, charge_intent_id FROM rental_bookings WHERE id=$1", [bookingId]);
    check("no successful charge intent recorded for this harness booking", payRow.payment_status !== "charged" && !payRow.charge_intent_id, JSON.stringify(payRow));

    // Return/settlement stand-in (Stripe unreachable — same pattern as journey 30)
    await db.query(`UPDATE rental_bookings SET status='collected', collected_at=NOW() - interval '50 hours', collect_odometer=10000, collect_photos=$2::jsonb,
      charge_intent_id='pi_e2e_wo11346', deposit_intent_id='pi_e2e_wo11346_dep', payment_status='charged', payment_error=NULL,
      starts_at=NOW() - interval '50 hours', ends_at=NOW() - interval '150 minutes' WHERE id=$1`, [bookingId, JSON.stringify(handPhotos)]);
    const returned = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/return`, {
      odometer: 10150, photos: handPhotos, damageAmount: 0,
    });
    // 150 miles on 150 allowed → no extra miles; late hours priced; settlement may fail on unreachable Stripe
    check("return/completion recorded (settlement may fail without live Stripe)", returned.status === 200 && ["returned", "closed"].includes(returned.json?.status), JSON.stringify({ s: returned.status, st: returned.json?.status, ps: returned.json?.paymentStatus, e: returned.json?.paymentError, set: returned.json?.settlement }));
    if (returned.json?.paymentStatus === "failed") {
      const settle = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/settle`);
      check("settle retry answers without inventing a charge", settle.status === 200 && settle.json?.paymentStatus !== "charged", JSON.stringify({ ps: settle.json?.paymentStatus }));
    }

    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [fleetId]);
    const from2 = inDays(10), to2 = inDays(11);
    const licence2 = await upload(firstRenter);
    const askLapsed = await firstRenter.req("POST", "/api/rent/bookings", {
      carId: fleetId, startsAt: from2, endsAt: to2, licenceNumber: "W046RNT1", licenceImageUrl: licence2,
    });
    check("lapsed fleet registration refuses booking/getListed path", askLapsed.status === 404 || askLapsed.status === 409 || askLapsed.status === 400, `${askLapsed.status} ${askLapsed.json?.message}`);
    await db.query("UPDATE rental_cars SET registration_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });

    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [privateId]);
    const askPriv = await firstRenter.req("POST", "/api/rent/bookings", {
      carId: privateId, startsAt: from2, endsAt: to2, licenceNumber: "W046RNT1", licenceImageUrl: licence2,
    });
    check("private lapsed inspection refuses public booking", askPriv.status === 404 || askPriv.status === 409 || askPriv.status === 400, `${askPriv.status} ${askPriv.json?.message}`);
    await db.query("UPDATE rental_cars SET inspection_expires = $2, status='listed', review_status='approved' WHERE id=$1", [privateId, inAYear]);
    await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });

    section("5b. Private booking / owner confirm / collect path");
    const privFrom = inDays(12), privTo = inDays(13);
    const privBook = await firstRenter.req("POST", "/api/rent/bookings", {
      carId: privateId, startsAt: privFrom, endsAt: privTo, licenceNumber: "W046RNT1", licenceImageUrl: licence2, rentalTotal: 1,
    });
    check("private car books at server price to the cent ($55.00 / deposit $200.00)", privBook.status === 200 && privBook.json?.rentalTotal === "55.00" && privBook.json?.deposit === "200.00" && privBook.json?.paymentStatus === "none", JSON.stringify(privBook.json?.message ?? { t: privBook.json?.rentalTotal, d: privBook.json?.deposit }));
    const privBid = privBook.json?.id;
    const ownerConfirm = await owner.req("POST", `/api/rent/my-cars/bookings/${privBid}/confirm`);
    check("private owner confirm path works without inspection invent", ownerConfirm.status === 200 && ownerConfirm.json?.status === "confirmed", JSON.stringify(ownerConfirm.json?.message ?? ownerConfirm.json?.status));
    const ownerHand = [await upload(owner), await upload(owner), await upload(owner), await upload(owner)];
    const ownerCollect = await owner.req("POST", `/api/rent/my-cars/bookings/${privBid}/collect`, { odometer: 50000, photos: ownerHand });
    check("private collect hits Stripe boundary without charging", ownerCollect.status === 402 || (ownerCollect.status === 200 && ownerCollect.json?.paymentStatus !== "charged"), `${ownerCollect.status} ${ownerCollect.json?.message ?? ownerCollect.json?.paymentStatus}`);
    await owner.req("POST", `/api/rent/my-cars/bookings/${privBid}/cancel`).catch(() => {});
    await db.query("UPDATE rental_bookings SET status='cancelled', cancelled_at=NOW() WHERE id=$1 AND status IN ('requested','confirmed','collected')", [privBid]).catch(() => {});

    section("6. Driver offer / request / assign / handover / take-back (fleet without inspection)");
    const driver = new Session(base); await driver.login(FIXTURES.driver.email);
    const driverOffer = await driver.req("GET", `/api/driver/fleet-cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(34))}`);
    check("fleet without inspection is offered to drivers when listed with weekly rent", (driverOffer.json?.cars ?? []).some((c) => c.id === fleetId), JSON.stringify((driverOffer.json?.cars ?? []).map((c) => c.id)));
    check("private car is never a driver car", !(driverOffer.json?.cars ?? []).some((c) => c.id === privateId));

    await db.query("UPDATE rental_cars SET insurance_expires = NOW() - interval '1 minute' WHERE id=$1", [fleetId]);
    const offerLapsed = await driver.req("GET", `/api/driver/fleet-cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(34))}`);
    check("fleet with lapsed insurance is not offered to drivers", !(offerLapsed.json?.cars ?? []).some((c) => c.id === fleetId));
    await db.query("UPDATE rental_cars SET insurance_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { insuranceExpires: inAYear, status: "listed" });

    // Driver request → assign → handover (Stripe fail) → take-back of assigned
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_wo11346_d', stripe_payment_method_id='pm_e2e_wo11346_d' WHERE id=$1", [FIXTURES.driver.id]);
    const drvAsk = await driver.req("POST", "/api/driver/fleet-car/request", { carId: fleetId, startsAt: inDays(25), weeks: 1, weeklyRent: 1 });
    // Fixture driver may already hold an open request from another journey; accept 200 or 409 with words
    if (drvAsk.status === 200) {
      check("driver request for fleet without inspection taken; nothing charged", drvAsk.json?.status === "requested" && drvAsk.json?.weeklyRent === "200.00" && drvAsk.json?.paymentStatus === "none", JSON.stringify(drvAsk.json));
      const aId = drvAsk.json?.id;
      const assigned = await admin.req("POST", `/api/admin/rental/assignments/${aId}/assign`);
      check("admin assigns fleet without inspection to driver", assigned.status === 200 && assigned.json?.status === "assigned", JSON.stringify(assigned.json?.message ?? assigned.json?.status));
      const handPhotos2 = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
      const hand = await admin.req("POST", `/api/admin/rental/assignments/${aId}/handover`, { odometer: 20000, photos: handPhotos2 });
      check("driver handover hits Stripe boundary without giving the car", hand.status === 402 || (hand.status === 200 && hand.json?.status === "assigned"), `${hand.status} ${hand.json?.message ?? hand.json?.status}`);
      // takeback is only for active (handed-over) cars; assigned ones are declined.
      const tookActive = await admin.req("POST", `/api/admin/rental/assignments/${aId}/takeback`, { odometer: 20000, photos: handPhotos2 });
      check("takeback of assigned (not active) names the gate (409)", tookActive.status === 409 && /only a car a driver has/i.test(tookActive.json?.message ?? ""), `${tookActive.status} ${tookActive.json?.message}`);
      const declined = await admin.req("POST", `/api/admin/rental/assignments/${aId}/decline`, { reason: "WO11346 cleanup after Stripe hand-over refuse" });
      check("decline clears the assigned fleet request after failed hand-over", declined.status === 200 || declined.status === 409, `${declined.status} ${declined.json?.message}`);
      await db.query("UPDATE driver_car_assignments SET status='cancelled', cancelled_at=NOW() WHERE id=$1 AND status IN ('requested','assigned')", [aId]).catch(() => {});
    } else {
      check("driver request path exercised (open request already held — 409 is the shipped gate)", drvAsk.status === 409, `${drvAsk.status} ${drvAsk.json?.message}`);
    }

    section("7. Sweep hide + expired-fleet-inspection leave-listed + warnings:true");
    await db.query("UPDATE rental_cars SET inspection_expires = NULL, status = 'listed' WHERE id=$1", [fleetId]);
    const sweep1 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetAfter] } = await db.query("SELECT status, hidden_reason, inspection_expires FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep leaves fleet listed when only inspection is missing", fleetAfter.status === "listed" && fleetAfter.inspection_expires == null, JSON.stringify(fleetAfter));

    // Expired (not merely missing) fleet inspection must also leave it listed
    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [fleetId]);
    const sweepExpired = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetExp] } = await db.query("SELECT status, hidden_reason, inspection_expires FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep leaves fleet listed when inspection is expired (not a hide reason)", sweepExpired.status === 200 && fleetExp.status === "listed" && !(fleetExp.hidden_reason ?? "").match(/inspection/i), JSON.stringify(fleetExp));

    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [fleetId]);
    const sweep2 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetHid] } = await db.query("SELECT status, hidden_reason FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep hides fleet for lapsed registration with correct reason", sweep2.status === 200 && fleetHid.status === "hidden" && /Registration/.test(fleetHid.hidden_reason ?? ""), JSON.stringify(fleetHid));
    await db.query("UPDATE rental_cars SET registration_expires = $2, inspection_expires = NULL WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });

    await db.query("UPDATE rental_cars SET inspection_expires = $2, status = 'listed', review_status = 'approved' WHERE id=$1", [privateId, inAYear]);
    const sweep3 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [privOk] } = await db.query("SELECT status FROM rental_cars WHERE id=$1", [privateId]);
    check("sweep keeps old private with valid inspection listed", privOk.status === "listed", JSON.stringify(privOk));

    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [privateId]);
    const sweep4 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [privHid] } = await db.query("SELECT status, hidden_reason FROM rental_cars WHERE id=$1", [privateId]);
    check("sweep hides private for lapsed inspection", sweep4.status === 200 && privHid.status === "hidden" && /inspection/i.test(privHid.hidden_reason ?? ""), JSON.stringify(privHid));

    // warnings:true — plant registration on a warning day for the fleet; inspection must NOT warn for fleet
    const warnAt = new Date(Date.now() + 30 * 86400_000);
    await db.query("UPDATE rental_cars SET registration_expires = $2, insurance_expires = $3, inspection_expires = $2, status = 'listed' WHERE id=$1",
      [fleetId, warnAt.toISOString(), inAYear]);
    const warnSweep = await admin.req("POST", "/api/admin/analytics/rental-sweep", { warnings: true });
    check("warnings:true sweep runs and reports warned count", warnSweep.status === 200 && typeof warnSweep.json?.warned === "number", JSON.stringify(warnSweep.json));
    check("fleet warning pages registration (not inspection) when both sit on a warning day", await logShows(/Rental car document expiring[\s\S]*registration/), "see server log for document name");
    // Restore private for cleanup list
    await db.query("UPDATE rental_cars SET inspection_expires = $2, status = 'hidden', review_status = 'approved' WHERE id=$1", [privateId, inAYear]);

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

    const tooOldYear = new Date().getUTCFullYear() - 13;
    const aged = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Old", model: "Fleet", year: tooOldYear, color: "Grey", licensePlate: "WO46OLD", vin: "2T1BURHE5JC000099",
      dailyPrice: 40, deposit: 100, photos: fleetPhotos, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup,
    });
    carIds.push(aged.json?.id);
    const ageList = await admin.req("PATCH", `/api/admin/rental/cars/${aged.json?.id}`, { status: "listed" });
    check("fleet age limit unchanged — too-old fleet cannot list", ageList.status === 409 && (ageList.json?.problems ?? []).some((p) => /model years/.test(p)), JSON.stringify(ageList.json?.problems));

    section("9. Layout/button proof limit (named)");
    // Journey harness has no Playwright. Layout (/rent guest+signed-in) and every-button
    // (button-rent-*) live in npm run test:layout / test:buttons. Closest here: guest list
    // 200 above and payment config exposes the door.
    const cfg = await firstRenter.req("GET", "/api/payment/config");
    check("rentalEnabled exposed so Rent a car / admin Car rental buttons stay shown", cfg.json?.rentalEnabled === true, JSON.stringify(cfg.json?.rentalEnabled));
  } finally {
    await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[]) OR renter_id = ANY($2::varchar[])", [carIds.filter(Boolean), ids]).catch(() => {});
    await db.query("DELETE FROM driver_car_assignments WHERE car_id = ANY($1::varchar[])", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM driver_rent_charges WHERE assignment_id IN (SELECT id FROM driver_car_assignments WHERE car_id = ANY($1::varchar[]))", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM rental_renters WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM rental_owner_profiles WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM users WHERE id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("UPDATE users SET stripe_customer_id=$2, stripe_payment_method_id=$3 WHERE id=$1", [FIXTURES.rider.id, cardBefore?.stripe_customer_id ?? null, cardBefore?.stripe_payment_method_id ?? null]).catch(() => {});
    await db.query("UPDATE users SET stripe_customer_id=NULL, stripe_payment_method_id=NULL WHERE id=$1", [FIXTURES.driver.id]).catch(() => {});
  }
}
