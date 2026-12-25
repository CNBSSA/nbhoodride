import { Session, check, section, FIXTURES, tinyPng, tinyPdf } from "./harness.mjs";

/**
 * Work #11376 — an already approved driver does not upload their licence again
 * for a public rental. Upload only is waived; the licence remains compulsory.
 * DOB / issued / expiry are collected once; age, tenure, expiry-through-rental
 * and driving-record clearance stay hard. Suspended / unapproved / no-image
 * keep the normal path. Privacy: licence never in the car gallery; signed-out
 * and other-user refused; owner and desk may see.
 *
 * Fictitious disposable local specimens only.
 */
export async function run({ base, db }) {
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const rider = new Session(base); await rider.login(FIXTURES.rider.email);
  const stamp = Date.now();
  const ids = [];
  const carIds = [];
  const upload = async (session, bytes = tinyPng(), type = "image/png") => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    return (await session.req("PUT", path, bytes, { "Content-Type": type })).status === 200 ? path : null;
  };
  const inDays = (d, h = 10) => { const t = new Date(Date.now() + d * 86400_000); t.setUTCHours(h, 0, 0, 0); return t.toISOString(); };
  const yearsAgo = (y, extraDays = 0) => {
    const t = new Date(inDays(3));
    t.setUTCFullYear(t.getUTCFullYear() - y);
    return new Date(t.getTime() - extraDays * 86400_000).toISOString().slice(0, 10);
  };
  const inAYear = inDays(365);
  const mkUser = async (label, { driver = false } = {}) => {
    const email = `e2e-11376-${label}-${stamp}@example.com`;
    const s = new Session(base); await s.csrf();
    await s.req("POST", "/api/auth/signup", {
      email, password: "Str0ng!Pass123", firstName: "Test", lastName: label,
      phone: `240555${String(stamp).slice(-4)}${label.length}`.slice(0, 10),
      termsAccepted: true, privacyAccepted: true,
    });
    const { rows: [u] } = await db.query("SELECT id FROM users WHERE email=$1", [email]);
    ids.push(u.id);
    await admin.req("POST", `/api/admin/users/${u.id}/approve`, {});
    await s.login(email, "Str0ng!Pass123");
    await db.query("UPDATE users SET stripe_customer_id=$2, stripe_payment_method_id=$3 WHERE id=$1",
      [u.id, `cus_e2e_11376_${label}`, `pm_e2e_11376_${label}`]);
    if (driver) {
      const licence = await upload(s);
      check(`${label}: uploads a licence into PG Ride's store`, !!licence);
      const licNo = `T${String(stamp).slice(-6)}${label}`.toUpperCase().slice(0, 12);
      // Real doors: apply, then documents screen PUTs (journey 29/31).
      check(`${label}: applies to drive`, (await s.req("POST", "/api/driver/profile", { licenseNumber: licNo, licenseState: "MD" })).status === 200);
      check(`${label}: saves licence on the application`, (await s.req("PUT", "/api/driver/profile", { licenseImageUrl: licence, licenseNumber: licNo })).status === 200);
      const insurance = await upload(s);
      const vphotos = [await upload(s), await upload(s), await upload(s), await upload(s)];
      await s.req("PUT", "/api/driver/profile", { insuranceImageUrl: insurance });
      await s.req("PUT", "/api/driver/profile", { vehiclePhotoUrls: vphotos });
      const approved = await admin.req("PATCH", `/api/admin/drivers/${u.id}`, { approvalStatus: "approved" });
      check(`${label}: operator approves the driver`, approved.status === 200, JSON.stringify(approved.json?.message ?? approved.status));
      // No rental_renters row: the defect was forcing a re-upload because me/save only read that table.
      await db.query("DELETE FROM rental_renters WHERE user_id=$1", [u.id]);
      return { session: s, id: u.id, email, licence, licenceNumber: licNo };
    }
    return { session: s, id: u.id, email };
  };

  try {
    section("List a disposable fleet car for the specimens");
    const bare = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Honda", model: "Civic", year: new Date().getUTCFullYear() - 1, color: "Silver",
      licensePlate: `P76${String(stamp).slice(-4)}`, dailyPrice: 40, deposit: 250,
    });
    check("admin adds a fleet car", bare.status === 200, JSON.stringify(bare.json?.message ?? bare.json));
    const carId = bare.json?.id; carIds.push(carId);
    const photos = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
    const listed = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, {
      vin: "1HGCM82633A004352", photos, inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
      pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" }, status: "listed",
    });
    check("car lists", listed.status === 200 && listed.json?.status === "listed", JSON.stringify(listed.json?.problems ?? listed.json?.message));
    const from = inDays(3), to = inDays(5);

    section("Approved not-suspended driver: /api/rent/me and booking without re-upload");
    const approved = await mkUser("ok", { driver: true });
    const me = await approved.session.req("GET", "/api/rent/me");
    check("me carries the driver licence image without a rental_renters row", me.status === 200 && me.json?.renter?.licenceImageUrl === approved.licence && me.json?.renter?.licenceReuse === "driver_profile", JSON.stringify(me.json?.renter));
    check("me does not invent DOB/issued/expiry (collected once at book)", !me.json?.renter?.dateOfBirth && !me.json?.renter?.licenceIssuedOn && !me.json?.renter?.licenceExpiresOn, JSON.stringify(me.json?.renter));
    const noDates = await approved.session.req("POST", "/api/rent/bookings", { carId, startsAt: from, endsAt: to });
    check("booking without DOB/issued/expiry is refused openly", noDates.status === 400 && /date of birth|issued|expires/i.test(noDates.json?.message ?? ""), JSON.stringify(noDates.json));
    const booked = await approved.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: from, endsAt: to,
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
      // no licenceImageUrl — reuse
    });
    check("approved driver books with no licenceImageUrl", booked.status === 200 && booked.json?.licenceImageUrl === approved.licence, JSON.stringify(booked.json?.message ?? booked.json));
    // Specimen money to the cent, once: 2 × $40.00 = $80.00 rental, $250.00 deposit, young fee $0.00.
    check("specimen rental total is exactly $80.00 (2 × $40.00)", booked.json?.rentalTotal === "80.00" && booked.json?.days === 2, JSON.stringify({ days: booked.json?.days, rentalTotal: booked.json?.rentalTotal, dailyPrice: booked.json?.dailyPrice }));
    check("specimen deposit is exactly $250.00", booked.json?.deposit === "250.00", JSON.stringify(booked.json?.deposit));
    check("specimen young-renter fee is exactly $0.00 (age ≥ 25)", booked.json?.youngRenterFee === "0.00", JSON.stringify(booked.json?.youngRenterFee));
    check("licence path is not among the car gallery photos", !(photos ?? []).includes(booked.json?.licenceImageUrl), JSON.stringify(photos));
    const pub = await rider.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const car = (pub.json ?? []).find((c) => c.id === carId);
    check("public car payload never lists the licence image", car && !(car.photos ?? []).includes(approved.licence), JSON.stringify(car?.photos));

    section("Privacy: signed-out / other-user refused; owner and desk may see");
    const signedOut = new Session(base);
    const so = await signedOut.req("GET", approved.licence);
    check("signed-out cannot fetch the licence image", so.status === 401 || so.status === 403, `${so.status}`);
    const other = await rider.req("GET", approved.licence);
    check("another signed-in user cannot fetch it", other.status === 403, `${other.status}`);
    const own = await approved.session.req("GET", approved.licence);
    check("the driver may fetch their own licence", own.status === 200, `${own.status}`);
    const desk = await admin.req("GET", approved.licence);
    check("the desk (admin) may fetch it", desk.status === 200, `${desk.status}`);
    check("signed-out cannot call /api/rent/me", (await signedOut.req("GET", "/api/rent/me")).status === 401);

    section("Hard refusals: age / tenure / expiry / driving record still apply");
    // Source: POST /api/rent/bookings/:id/cancel → renterView(cancelRental) — 200 + status cancelled
    // while still requested/confirmed (RENTER_MAY_CANCEL). Do not substitute confirm labels.
    const cancelledRequested = await approved.session.req("POST", `/api/rent/bookings/${booked.json?.id}/cancel`, {});
    check(
      "renter cancel POST of requested booking returns 200 with cancelled shape",
      cancelledRequested.status === 200
        && cancelledRequested.json?.id === booked.json?.id
        && cancelledRequested.json?.status === "cancelled"
        && cancelledRequested.json?.paymentStatus === "none",
      JSON.stringify({ status: cancelledRequested.status, body: cancelledRequested.json }),
    );
    const young = await approved.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: from, endsAt: to,
      dateOfBirth: yearsAgo(20), licenceIssuedOn: yearsAgo(5), licenceExpiresOn: "2035-06-01",
    });
    check("under 21 refused", young.status === 400 && /at least 21/.test(young.json?.message ?? ""), JSON.stringify(young.json));
    const shortTenure = await approved.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: from, endsAt: to,
      dateOfBirth: yearsAgo(23), licenceIssuedOn: yearsAgo(1, 30), licenceExpiresOn: "2035-06-01",
    });
    check("under-25 short tenure refused", shortTenure.status === 400 && /Under 25.*2 years/.test(shortTenure.json?.message ?? ""), JSON.stringify(shortTenure.json));
    const expired = await approved.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: from, endsAt: to,
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: from.slice(0, 10),
    });
    check("licence expiring before return refused", expired.status === 400 && /expires before/.test(expired.json?.message ?? ""), JSON.stringify(expired.json));
    const okAsk = await approved.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: from, endsAt: to,
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
    });
    check("valid facts accepted again", okAsk.status === 200, JSON.stringify(okAsk.json?.message ?? okAsk.json?.status));
    // Source: GET /api/admin/rental/renters → listRentersToCheck() shape
    // { standard, validDays, renters:[{ userId, licenceNumber, licenceImageUrl, recordStatus, needsCheck, ... }] }.
    // After saveRenterFacts the specimen is pending with a requested booking → needsCheck true.
    const rentersList = await admin.req("GET", "/api/admin/rental/renters");
    const renterRow = (rentersList.json?.renters ?? []).find((r) => r.userId === approved.id);
    check(
      "admin renters list contains the specimen pending driving-record check",
      rentersList.status === 200
        && typeof rentersList.json?.standard === "string"
        && /DUI/.test(rentersList.json?.standard ?? "")
        && Array.isArray(rentersList.json?.renters)
        && renterRow?.userId === approved.id
        && renterRow?.licenceNumber === approved.licenceNumber
        && renterRow?.licenceImageUrl === approved.licence
        && renterRow?.recordStatus === "pending"
        && renterRow?.needsCheck === true,
      JSON.stringify({ status: rentersList.status, standard: rentersList.json?.standard, row: renterRow }),
    );
    const earlyConfirm = await admin.req("POST", `/api/admin/rental/bookings/${okAsk.json?.id}/confirm`);
    check("confirm without driving-record clearance refused", earlyConfirm.status === 409 && /driving record/i.test(earlyConfirm.json?.message ?? ""), `${earlyConfirm.status} ${earlyConfirm.json?.message}`);
    // Source: POST /api/admin/rental/renters/:userId/record → recordDrivingRecord() returns the
    // rental_renters row (userId, recordStatus, recordCheckedAt, …). Exact status/shape — not confirm.
    const recordCleared = await admin.req("POST", `/api/admin/rental/renters/${approved.id}/record`, { result: "cleared" });
    check(
      "admin driving-record POST clears the specimen",
      recordCleared.status === 200
        && recordCleared.json?.userId === approved.id
        && recordCleared.json?.recordStatus === "cleared"
        && !!recordCleared.json?.recordCheckedAt
        && recordCleared.json?.licenceImageUrl === approved.licence
        && recordCleared.json?.licenceNumber === approved.licenceNumber,
      JSON.stringify({ status: recordCleared.status, body: recordCleared.json }),
    );
    const confirmed = await admin.req("POST", `/api/admin/rental/bookings/${okAsk.json?.id}/confirm`);
    check("after clearance, confirm works", confirmed.status === 200 && confirmed.json?.status === "confirmed", `${confirmed.status} ${confirmed.json?.message}`);
    check("confirmed specimen still pins $80.00 / $250.00 / $0.00 young fee", confirmed.json?.rentalTotal === "80.00" && confirmed.json?.deposit === "250.00" && confirmed.json?.youngRenterFee === "0.00", JSON.stringify({ rentalTotal: confirmed.json?.rentalTotal, deposit: confirmed.json?.deposit, youngRenterFee: confirmed.json?.youngRenterFee }));
    // Collect neighbour through the shared harness Stripe stub pattern: Stripe is
    // armed with a fake key and no STRIPE_API_BASE_FOR_TESTS, so the API is
    // unreachable — the same safe boundary journey 30 proves. Successful collect
    // (charge $80.00 + hold $250.00 once) is unexecuted here; journey 56 covers
    // successful collect under an in-process Stripe stub.
    const handPhotos = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
    const collectBoundary = await admin.req("POST", `/api/admin/rental/bookings/${okAsk.json?.id}/collect`, { odometer: 10000, photos: handPhotos });
    check("collect boundary: unreachable Stripe refuses hand-over with charge failure (402)", collectBoundary.status === 402 && /could not be charged/i.test(collectBoundary.json?.message ?? ""), `${collectBoundary.status} ${collectBoundary.json?.message}`);
    const afterCollect = await admin.req("GET", "/api/admin/rental/bookings");
    const stillConfirmed = (afterCollect.json ?? []).find((b) => b.id === okAsk.json?.id);
    check("collect left booking confirmed — successful collect ($80.00 charge + $250.00 hold once) unexecuted in shared harness (no STRIPE_API_BASE_FOR_TESTS); journey 56 covers success under in-process Stripe stub", stillConfirmed?.status === "confirmed", JSON.stringify({ status: stillConfirmed?.status, collect: collectBoundary.status }));
    await approved.session.req("POST", `/api/rent/bookings/${okAsk.json?.id}/cancel`, {});

    section("Suspended / unapproved / no-image keep the normal upload path");
    const suspended = await mkUser("sus", { driver: true });
    await admin.req("PATCH", `/api/admin/drivers/${suspended.id}`, { isSuspended: true });
    await db.query("DELETE FROM rental_renters WHERE user_id=$1", [suspended.id]);
    const susMe = await suspended.session.req("GET", "/api/rent/me");
    check("suspended driver me has no reusable licence", !susMe.json?.renter?.licenceImageUrl, JSON.stringify(susMe.json?.renter));
    const susBook = await suspended.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(10), endsAt: inDays(11),
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
      licenceNumber: "S1234567",
    });
    check("suspended without upload refused on normal path", susBook.status === 400 && /licence photo/i.test(susBook.json?.message ?? ""), JSON.stringify(susBook.json));

    const pending = await mkUser("pen", { driver: true });
    await admin.req("PATCH", `/api/admin/drivers/${pending.id}`, { approvalStatus: "pending" });
    await db.query("DELETE FROM rental_renters WHERE user_id=$1", [pending.id]);
    const penBook = await pending.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(12), endsAt: inDays(13),
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
      licenceNumber: "P1234567",
    });
    check("unapproved without upload refused on normal path", penBook.status === 400 && /licence photo/i.test(penBook.json?.message ?? ""), JSON.stringify(penBook.json));

    const noImg = await mkUser("noi", { driver: true });
    await db.query("UPDATE driver_profiles SET license_image_url=NULL WHERE user_id=$1", [noImg.id]);
    await db.query("DELETE FROM rental_renters WHERE user_id=$1", [noImg.id]);
    const noImgBook = await noImg.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(14), endsAt: inDays(15),
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
      licenceNumber: "N1234567",
    });
    check("approved but no-image refused on normal path", noImgBook.status === 400 && /licence photo/i.test(noImgBook.json?.message ?? ""), JSON.stringify(noImgBook.json));

    section("Legacy/unusable profile image → named re-upload, never copied");
    const legacy = await mkUser("leg", { driver: true });
    await db.query("UPDATE driver_profiles SET license_image_url=$2 WHERE user_id=$1", [legacy.id, "https://cdn.example/legacy-licence.jpg"]);
    await db.query("DELETE FROM rental_renters WHERE user_id=$1", [legacy.id]);
    const legBook = await legacy.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(16), endsAt: inDays(17),
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
      licenceNumber: "L1234567",
    });
    check("legacy image refused with named re-upload words", legBook.status === 400 && /cannot be used for a rental/i.test(legBook.json?.message ?? ""), JSON.stringify(legBook.json));

    section("Foreign-owned valid db-upload → named re-upload (ownership, exact status/message)");
    const foreignOwner = await mkUser("fox", { driver: true });
    // Rider uploads a valid PNG into PG Ride's store; the approved driver's profile
    // is pointed at that foreign path (shape-valid, ownership fails).
    const foreignPath = await upload(rider);
    check("foreign specimen: rider uploads a valid db-upload", !!foreignPath);
    await db.query("UPDATE driver_profiles SET license_image_url=$2 WHERE user_id=$1", [foreignOwner.id, foreignPath]);
    await db.query("DELETE FROM rental_renters WHERE user_id=$1", [foreignOwner.id]);
    const forBook = await foreignOwner.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(22), endsAt: inDays(23),
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
      licenceNumber: "F1234567",
    });
    check("foreign-owned valid db-upload refused with named re-upload (403)", forBook.status === 403 && /cannot be used for a rental/i.test(forBook.json?.message ?? ""), `${forBook.status} ${JSON.stringify(forBook.json)}`);

    section("Wrong content-type on owned db-upload → named re-upload (exact status/message)");
    const badType = await mkUser("bad", { driver: true });
    const badId = String(badType.licence ?? "").split("/").pop();
    check("wrong-content specimen has a db-upload id", !!badId && /^[0-9a-f-]{36}$/i.test(badId));
    await db.query("UPDATE stored_objects SET content_type='text/html' WHERE id=$1", [badId]);
    await db.query("DELETE FROM rental_renters WHERE user_id=$1", [badType.id]);
    const badBook = await badType.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(24), endsAt: inDays(25),
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
      licenceNumber: "B1234567",
    });
    check("wrong content-type refused with named re-upload (400)", badBook.status === 400 && /cannot be used for a rental/i.test(badBook.json?.message ?? ""), `${badBook.status} ${JSON.stringify(badBook.json)}`);

    section("Ordinary rider path still works; My rentals neighbour");
    const ordinary = await mkUser("rid");
    const ordLicence = await upload(ordinary.session);
    const ordBook = await ordinary.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(18), endsAt: inDays(19),
      licenceNumber: "R1234567", licenceImageUrl: ordLicence,
      dateOfBirth: yearsAgo(40), licenceIssuedOn: yearsAgo(15), licenceExpiresOn: "2036-01-01",
    });
    check("ordinary rider with upload still books", ordBook.status === 200, JSON.stringify(ordBook.json?.message ?? ordBook.json?.status));
    const mine = await ordinary.session.req("GET", "/api/rent/bookings");
    check("My rentals lists their request", mine.status === 200 && (mine.json ?? []).some((b) => b.id === ordBook.json?.id), JSON.stringify((mine.json ?? []).length));
    await ordinary.session.req("POST", `/api/rent/bookings/${ordBook.json?.id}/cancel`, {});

    section("Neighbours: rider application / fleet cars / admin doors");
    // Rider signup path (no driver): already covered by ordinary specimen.
    // This fleet car was listed without weeklyDriverRent, so it is not offered
    // to drivers — exact expected outcome (not a soft !== 500).
    const fleetAsk = await approved.session.req("POST", "/api/driver/fleet-car/request", { carId, weeks: 1, startsAt: inDays(30) });
    check("fleet-car request for a car with no weeklyDriverRent is 404 not offered to drivers", fleetAsk.status === 404 && /not offered to drivers/i.test(fleetAsk.json?.message ?? ""), `${fleetAsk.status} ${fleetAsk.json?.message}`);
    // Admin bookings list still returns the cleared driver's prior rows shape.
    const all = await admin.req("GET", "/api/admin/rental/bookings");
    check("admin bookings list still loads", all.status === 200 && Array.isArray(all.json), `${all.status}`);

    // PDF licence also reusable (verifiedStorePath allowPdf).
    section("PDF licence on an approved driver is reusable");
    const pdfDriver = await mkUser("pdf", { driver: true });
    const pdf = await upload(pdfDriver.session, tinyPdf(), "application/pdf");
    await pdfDriver.session.req("PUT", "/api/driver/profile", { licenseImageUrl: pdf, licenseNumber: `PDF${stamp}`.slice(0, 12) });
    await db.query("DELETE FROM rental_renters WHERE user_id=$1", [pdfDriver.id]);
    const pdfBook = await pdfDriver.session.req("POST", "/api/rent/bookings", {
      carId, startsAt: inDays(20), endsAt: inDays(21),
      dateOfBirth: yearsAgo(35), licenceIssuedOn: yearsAgo(10), licenceExpiresOn: "2035-06-01",
    });
    check("approved driver with PDF licence reuses it", pdfBook.status === 200 && pdfBook.json?.licenceImageUrl === pdf, JSON.stringify(pdfBook.json?.message ?? pdfBook.json));
    await pdfDriver.session.req("POST", `/api/rent/bookings/${pdfBook.json?.id}/cancel`, {});
  } finally {
    for (const id of carIds) {
      await db.query("DELETE FROM rental_bookings WHERE car_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM rental_cars WHERE id=$1", [id]).catch(() => {});
    }
    if (ids.length) {
      await db.query("DELETE FROM rental_bookings WHERE renter_id = ANY($1::varchar[])", [ids]).catch(() => {});
      await db.query("DELETE FROM rental_renters WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
      await db.query("DELETE FROM vehicles WHERE driver_profile_id IN (SELECT id FROM driver_profiles WHERE user_id = ANY($1::varchar[]))", [ids]).catch(() => {});
      await db.query("DELETE FROM driver_profiles WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
      await db.query("DELETE FROM users WHERE id = ANY($1::varchar[])", [ids]).catch(() => {});
    }
  }
}
