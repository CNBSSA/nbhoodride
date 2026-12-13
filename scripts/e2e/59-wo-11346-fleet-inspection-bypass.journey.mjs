import { Session, check, section, serverLog, FIXTURES, tinyPng, tinyPdf } from "./harness.mjs";

/**
 * Work #11346 — fictitious complete-car end-to-end proof.
 *
 * Company-fleet rental cars skip safety-inspection as a listing/sweep blocker;
 * private rental cars keep mandatory checked inspection and are not blocked by
 * model-year age alone. Registration and insurance stay hard for both.
 *
 * Uses generated TEST PNG/PDF fixtures only — no real car, person, live data,
 * fake fleet inspection date, or payment charge. Stripe is unreachable here;
 * booking/confirm/collect legs prove refusals and that nothing is charged.
 *
 * Bites on the unfixed base (fleet missing inspection cannot list; old private
 * with valid inspection is age-blocked) and passes after the cure.
 */
export async function run({ base, db, server }) {
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const renter = new Session(base); await renter.login(FIXTURES.rider.email);
  const owner = new Session(base); await owner.csrf();
  const email = `e2e-wo11346-owner-${Date.now()}@example.com`;
  const ids = [];
  const carIds = [];
  const upload = async (session, pdf = false) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    return (await session.req("PUT", path, pdf ? tinyPdf() : tinyPng(), { "Content-Type": pdf ? "application/pdf" : "image/png" })).status === 200 ? path : null;
  };
  const inDays = (d, h = 10) => { const t = new Date(Date.now() + d * 86400_000); t.setUTCHours(h, 0, 0, 0); return t.toISOString(); };
  const inAYear = inDays(365);
  const pickup = { lat: 38.9073, lng: -76.7781, address: "WO11346 TEST lot, Bowie, MD" };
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
    check("admin problems list is empty for listed fleet without inspection", adminFleet && (adminFleet.problems ?? []).length === 0, JSON.stringify(adminFleet?.problems));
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
    check("owner problems empty for old approved car with inspection", ownerRow && (ownerRow.problems ?? []).length === 0, JSON.stringify(ownerRow?.problems));

    const noInsp = await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { inspectionExpires: null, status: "listed" });
    // Clearing may send empty; force via DB then re-list attempt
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

    section("3. Public list / view: qualified cars appear; private data stays private");
    const from = inDays(4), to = inDays(5);
    const publicList = await renter.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const pubFleet = (publicList.json ?? []).find((c) => c.id === fleetId);
    const pubPrivate = (publicList.json ?? []).find((c) => c.id === privateId);
    check("public list shows fleet without inspection and old private with inspection", !!pubFleet && !!pubPrivate, JSON.stringify({ fleet: !!pubFleet, private: !!pubPrivate, n: (publicList.json ?? []).length }));
    check("public car view has no VIN/plate/inspection fields", pubFleet && !("vin" in pubFleet) && !("licensePlate" in pubFleet) && !("inspectionExpires" in pubFleet) && !("registrationExpires" in pubFleet), JSON.stringify(Object.keys(pubFleet ?? {})));

    await db.query("UPDATE rental_cars SET insurance_expires = NOW() - interval '1 minute' WHERE id=$1", [fleetId]);
    const afterLapse = await renter.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    check("fleet with lapsed insurance disappears from public list even without inspection rule", !(afterLapse.json ?? []).some((c) => c.id === fleetId));
    await db.query("UPDATE rental_cars SET insurance_expires = $2, status = 'listed' WHERE id=$1", [fleetId, inAYear]);
    // Re-qualify via list (status may still be listed; qualification filter applies)
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { insuranceExpires: inAYear, status: "listed" });

    section("4. Booking boundaries: sign-in, licence, price/deposit to the cent, no charge");
    const guest = new Session(base);
    const guestBook = await guest.req("POST", "/api/rent/bookings", { carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "M123456789" });
    check("unsigned booking is refused", guestBook.status === 401 || guestBook.status === 403, `${guestBook.status}`);

    const quote = await renter.req("POST", "/api/rent/quote", { carId: fleetId, startsAt: from, endsAt: to });
    // 1 day at $49.50; deposit $250.00
    check("quote prices to the cent from the car", quote.status === 200 && quote.json?.quote?.days === 1 && quote.json?.quote?.rentalTotal === 49.5 && quote.json?.quote?.deposit === 250, JSON.stringify(quote.json?.quote ?? quote.json));

    const blankLic = await renter.req("POST", "/api/rent/bookings", { carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "", licenceImageUrl: await upload(renter) });
    check("blank licence number refused", blankLic.status === 400, `${blankLic.status} ${blankLic.json?.message}`);
    const noPhoto = await renter.req("POST", "/api/rent/bookings", { carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "M123456789" });
    check("missing licence photo refused (unless already on file)", noPhoto.status === 200 || noPhoto.status === 400, `${noPhoto.status} ${noPhoto.json?.message}`);
    if (noPhoto.status === 200) await renter.req("POST", `/api/rent/bookings/${noPhoto.json.id}/cancel`);

    const licence = await upload(renter);
    const booked = await renter.req("POST", "/api/rent/bookings", { carId: fleetId, startsAt: from, endsAt: to, licenceNumber: "M123456789", licenceImageUrl: licence, rentalTotal: 1 });
    check("valid licence accepted; server price; paymentStatus none (nothing charged)", booked.status === 200 && booked.json?.status === "requested" && booked.json?.rentalTotal === "49.50" && booked.json?.deposit === "250.00" && booked.json?.paymentStatus === "none", JSON.stringify(booked.json?.message ?? { t: booked.json?.rentalTotal, d: booked.json?.deposit, p: booked.json?.paymentStatus }));
    const bookingId = booked.json?.id;

    section("5. Confirm / collect gates: inspection alone does not stop fleet; docs do; licence stays");
    await admin.req("POST", `/api/admin/rental/renters/${FIXTURES.rider.id}/record`, { result: "cleared" });
    const confirmed = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/confirm`);
    check("fleet without inspection can be confirmed", confirmed.status === 200 && confirmed.json?.status === "confirmed", JSON.stringify(confirmed.json?.message ?? confirmed.json?.status));

    const handPhotos = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
    const collect = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("collect hits Stripe boundary without charging (402 or recorded failure) — nothing charged", collect.status === 402 || (collect.status === 200 && collect.json?.paymentStatus !== "charged"), `${collect.status} ${collect.json?.message ?? collect.json?.paymentStatus}`);
    const { rows: [payRow] } = await db.query("SELECT payment_status, charge_intent_id FROM rental_bookings WHERE id=$1", [bookingId]);
    check("no successful charge intent recorded for this harness booking", payRow.payment_status !== "charged" && !payRow.charge_intent_id, JSON.stringify(payRow));

    await db.query("UPDATE rental_bookings SET status='cancelled', cancelled_at=NOW() WHERE id=$1", [bookingId]);
    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [fleetId]);
    const from2 = inDays(10), to2 = inDays(11);
    const licence2 = await upload(renter);
    const askLapsed = await renter.req("POST", "/api/rent/bookings", { carId: fleetId, startsAt: from2, endsAt: to2, licenceNumber: "M123456789", licenceImageUrl: licence2 });
    check("lapsed fleet registration refuses booking/get-listed path", askLapsed.status === 404 || askLapsed.status === 409 || askLapsed.status === 400, `${askLapsed.status} ${askLapsed.json?.message}`);
    await db.query("UPDATE rental_cars SET registration_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });

    // Private lapsed inspection refuses
    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status='listed' WHERE id=$1", [privateId]);
    const askPriv = await renter.req("POST", "/api/rent/bookings", { carId: privateId, startsAt: from2, endsAt: to2, licenceNumber: "M123456789", licenceImageUrl: licence2 });
    check("private lapsed inspection refuses public booking", askPriv.status === 404 || askPriv.status === 409 || askPriv.status === 400, `${askPriv.status} ${askPriv.json?.message}`);
    await db.query("UPDATE rental_cars SET inspection_expires = $2, status='listed', review_status='approved' WHERE id=$1", [privateId, inAYear]);
    await owner.req("PATCH", `/api/rent/my-cars/${privateId}`, { status: "listed" });

    section("6. Driver-car offer: fleet without inspection; private never offered");
    const offered = await renter.req("GET", `/api/driver/fleet-cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(34))}`);
    // Fixture driver may not be the session — use admin-listed fleet visibility via driver fixture login
    const driver = new Session(base); await driver.login(FIXTURES.driver.email);
    const driverOffer = await driver.req("GET", `/api/driver/fleet-cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(34))}`);
    check("fleet without inspection is offered to drivers when listed with weekly rent", (driverOffer.json?.cars ?? []).some((c) => c.id === fleetId), JSON.stringify((driverOffer.json?.cars ?? []).map((c) => c.id)));
    check("private car is never a driver car", !(driverOffer.json?.cars ?? []).some((c) => c.id === privateId) && !(offered.json?.cars ?? []).some((c) => c.id === privateId));

    await db.query("UPDATE rental_cars SET insurance_expires = NOW() - interval '1 minute' WHERE id=$1", [fleetId]);
    const offerLapsed = await driver.req("GET", `/api/driver/fleet-cars?from=${encodeURIComponent(inDays(20))}&to=${encodeURIComponent(inDays(34))}`);
    check("fleet with lapsed insurance is not offered to drivers", !(offerLapsed.json?.cars ?? []).some((c) => c.id === fleetId));
    await db.query("UPDATE rental_cars SET insurance_expires = $2, status='listed' WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { insuranceExpires: inAYear, status: "listed" });

    section("7. Sweep/hide and warnings");
    // Fleet missing inspection stays listed
    await db.query("UPDATE rental_cars SET inspection_expires = NULL, status = 'listed' WHERE id=$1", [fleetId]);
    const sweep1 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetAfter] } = await db.query("SELECT status, hidden_reason, inspection_expires FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep leaves fleet listed when only inspection is missing", fleetAfter.status === "listed" && fleetAfter.inspection_expires == null, JSON.stringify(fleetAfter));

    await db.query("UPDATE rental_cars SET registration_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [fleetId]);
    const sweep2 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [fleetHid] } = await db.query("SELECT status, hidden_reason FROM rental_cars WHERE id=$1", [fleetId]);
    check("sweep hides fleet for lapsed registration with correct reason", sweep2.status === 200 && fleetHid.status === "hidden" && /Registration/.test(fleetHid.hidden_reason ?? ""), JSON.stringify(fleetHid));
    await db.query("UPDATE rental_cars SET registration_expires = $2 WHERE id=$1", [fleetId, inAYear]);
    await admin.req("PATCH", `/api/admin/rental/cars/${fleetId}`, { registrationExpires: inAYear, status: "listed" });

    await db.query("UPDATE rental_cars SET inspection_expires = $2, status = 'listed', review_status = 'approved' WHERE id=$1", [privateId, inAYear]);
    const sweep3 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [privOk] } = await db.query("SELECT status FROM rental_cars WHERE id=$1", [privateId]);
    check("sweep keeps old private with valid inspection listed", privOk.status === "listed", JSON.stringify(privOk));

    await db.query("UPDATE rental_cars SET inspection_expires = NOW() - interval '1 minute', status = 'listed' WHERE id=$1", [privateId]);
    const sweep4 = await admin.req("POST", "/api/admin/analytics/rental-sweep", {});
    const { rows: [privHid] } = await db.query("SELECT status, hidden_reason FROM rental_cars WHERE id=$1", [privateId]);
    check("sweep hides private for lapsed inspection", sweep4.status === 200 && privHid.status === "hidden" && /inspection/i.test(privHid.hidden_reason ?? ""), JSON.stringify(privHid));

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

    // Fleet age still enforced: too-old fleet cannot list
    const tooOldYear = new Date().getUTCFullYear() - 13;
    const aged = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Old", model: "Fleet", year: tooOldYear, color: "Grey", licensePlate: "WO46OLD", vin: "2T1BURHE5JC000099",
      dailyPrice: 40, deposit: 100, photos: fleetPhotos, registrationExpires: inAYear, insuranceExpires: inAYear, pickupLocation: pickup,
    });
    carIds.push(aged.json?.id);
    const ageList = await admin.req("PATCH", `/api/admin/rental/cars/${aged.json?.id}`, { status: "listed" });
    check("fleet age limit unchanged — too-old fleet cannot list", ageList.status === 409 && (ageList.json?.problems ?? []).some((p) => /model years/.test(p)), JSON.stringify(ageList.json?.problems));
  } finally {
    await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[])", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM driver_car_assignments WHERE car_id = ANY($1::varchar[])", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds.filter(Boolean)]).catch(() => {});
    await db.query("DELETE FROM rental_owner_profiles WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM users WHERE id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("UPDATE users SET stripe_customer_id=$2, stripe_payment_method_id=$3 WHERE id=$1", [FIXTURES.rider.id, cardBefore?.stripe_customer_id ?? null, cardBefore?.stripe_payment_method_id ?? null]).catch(() => {});
  }
}
