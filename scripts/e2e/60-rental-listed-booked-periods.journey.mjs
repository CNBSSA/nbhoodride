import { Session, check, section, FIXTURES, tinyPng } from "./harness.mjs";

/**
 * WO #11159 — listed rental cars stay visible; booked for exact periods only.
 * Complements journey 30 overlap section with adjacent windows, declined
 * holds, assignment holds, and quote/book refusal unchanged.
 */
export async function run({ base, db }) {
  const admin = new Session(base);
  await admin.login(FIXTURES.admin.email);
  const rider = new Session(base);
  await rider.login(FIXTURES.rider.email);
  const inDays = (d, h = 10) => {
    const t = new Date(Date.now() + d * 86400_000);
    t.setUTCHours(h, 0, 0, 0);
    return t.toISOString();
  };
  const inAYear = inDays(365);
  const upload = async (session) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    const put = await session.req("PUT", path, tinyPng(), { "Content-Type": "image/png" });
    return put.status === 200 ? path : null;
  };
  const carIds = [];
  const { rows: [stripeBefore] } = await db.query(
    "SELECT stripe_customer_id, stripe_payment_method_id FROM users WHERE id=$1",
    [FIXTURES.rider.id],
  );
  try {
    section("Listed qualified car with a confirmed hold");
    const created = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Honda", model: "Fit", year: new Date().getUTCFullYear() - 2, color: "Blue", licensePlate: "PGR11159",
      dailyPrice: 40, deposit: 200, milesPerDay: 80, extraMileFee: 0.5, lateHourFee: 10,
    });
    const carId = created.json?.id;
    carIds.push(carId);
    const photos = [await upload(admin), await upload(admin), await upload(admin), await upload(admin)];
    await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, {
      vin: "3HGGK5H49JM711159", photos, inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
      pickupLocation: { lat: 38.9, lng: -76.8, address: "Lot A" }, status: "listed",
    });
    const holdStart = inDays(5);
    const holdEnd = new Date(new Date(holdStart).getTime() + 48 * 3600_000).toISOString();
    await db.query(
      `INSERT INTO rental_bookings (car_id, renter_id, starts_at, ends_at, days, daily_price, rental_total, deposit, miles_allowed, status, licence_number, licence_image_url)
       VALUES ($1,$2,$3,$4,2,'40.00','80.00','200.00',160,'confirmed','X11159','/api/objects/db-upload/00000000-0000-4000-8000-0000000000b1')`,
      [carId, FIXTURES.driver.id, holdStart, holdEnd],
    );
    const overlapFrom = holdStart;
    const overlapTo = new Date(new Date(holdStart).getTime() + 24 * 3600_000).toISOString();
    const overlapList = await rider.req("GET", `/api/rent/cars?from=${encodeURIComponent(overlapFrom)}&to=${encodeURIComponent(overlapTo)}`);
    const overlapRow = (overlapList.json ?? []).find((c) => c.id === carId);
    check("WO11159-1 overlapping browse still lists the car", overlapList.status === 200 && !!overlapRow, `${overlapList.status}`);
    check("WO11159-2 tagged booked for that window", overlapRow?.bookedForWindow === true, JSON.stringify(overlapRow));
    check("WO11159-2a daily price is $40.00/day on the public row", overlapRow?.dailyPrice === "40.00", JSON.stringify(overlapRow?.dailyPrice));
    check("WO11159-2b deposit is $200.00 on the public row", overlapRow?.deposit === "200.00", JSON.stringify(overlapRow?.deposit));

    const adjacentFrom = holdEnd;
    const adjacentTo = new Date(new Date(holdEnd).getTime() + 24 * 3600_000).toISOString();
    const adjList = await rider.req("GET", `/api/rent/cars?from=${encodeURIComponent(adjacentFrom)}&to=${encodeURIComponent(adjacentTo)}`);
    const adjRow = (adjList.json ?? []).find((c) => c.id === carId);
    check("WO11159-3 adjacent window is available", adjRow?.bookedForWindow === false, JSON.stringify(adjRow));

    const beforeFrom = inDays(2);
    const beforeTo = new Date(new Date(holdStart).getTime() - 3600_000).toISOString();
    const beforeList = await rider.req("GET", `/api/rent/cars?from=${encodeURIComponent(beforeFrom)}&to=${encodeURIComponent(beforeTo)}`);
    check("WO11159-4 before the hold is available", (beforeList.json ?? []).find((c) => c.id === carId)?.bookedForWindow === false);

    section("Declined booking does not tag the car booked");
    await db.query(`INSERT INTO rental_bookings (car_id, renter_id, starts_at, ends_at, days, daily_price, rental_total, deposit, miles_allowed, status, licence_number, licence_image_url)
      VALUES ($1,$2,$3,$4,1,'40.00','40.00','200.00',80,'declined','X2','/api/objects/db-upload/00000000-0000-4000-8000-0000000000b2')`,
    [carId, FIXTURES.driver.id, inDays(30), inDays(31)]);
    const noWin = await rider.req("GET", "/api/rent/cars");
    const bare = (noWin.json ?? []).find((c) => c.id === carId);
    const declinedStart = inDays(30);
    check("WO11159-5 declined booking is not in bookedPeriods", bare && !bare.bookedPeriods?.some((p) => p.startsAt === new Date(declinedStart).toISOString()), JSON.stringify(bare?.bookedPeriods));
    const { rows: [declRow] } = await db.query(
      "SELECT status FROM rental_bookings WHERE car_id=$1 AND starts_at=$2::timestamptz LIMIT 1",
      [carId, declinedStart],
    );
    check("WO11159-5a declined hold status is declined, not cancelled", declRow?.status === "declined", JSON.stringify(declRow?.status));
    await db.query(
      `INSERT INTO rental_bookings (car_id, renter_id, starts_at, ends_at, days, daily_price, rental_total, deposit, miles_allowed, status, licence_number, licence_image_url)
       VALUES ($1,$2,$3,$4,2,'40.00','80.00','200.00',160,'returned','Xpast','/api/objects/db-upload/00000000-0000-4000-8000-0000000000b3')`,
      [carId, FIXTURES.driver.id, inDays(-10), inDays(-8)],
    );
    const afterPast = (await rider.req("GET", "/api/rent/cars")).json?.find((c) => c.id === carId);
    check("WO11159-5b past returned stay is not in bookedPeriods", afterPast && !afterPast.bookedPeriods?.some((p) => p.startsAt === new Date(inDays(-10)).toISOString()), JSON.stringify(afterPast?.bookedPeriods));
    const periods = afterPast?.bookedPeriods ?? [];
    check("WO11159-5c bookedPeriods are sorted by start", periods.every((p, i) => i === 0 || periods[i - 1].startsAt <= p.startsAt));

    section("Privacy and booking refusal unchanged");
    check("WO11159-6 bookedPeriods have only dates", overlapRow?.bookedPeriods?.every((p) => Object.keys(p).sort().join() === "endsAt,startsAt"));
    check("WO11159-7 no booking id on the public row", overlapRow && !("bookingId" in overlapRow) && overlapRow.bookedPeriods?.every((p) => !("id" in p)));
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_11159', stripe_payment_method_id='pm_e2e' WHERE id=$1", [FIXTURES.rider.id]);
    const refuse = await rider.req("POST", "/api/rent/bookings", {
      carId, startsAt: overlapFrom, endsAt: overlapTo, licenceNumber: "M11159001",
      // A real upload of the rider's own: the licence photo is checked before
      // the overlap, so an invented path was refused for the wrong reason
      // whenever the rider had no licence on file (the whole suite on one server).
      licenceImageUrl: await upload(rider),
      dateOfBirth: "1990-01-01", licenceIssuedOn: "2015-01-01", licenceExpiresOn: "2030-01-01",
    });
    check("WO11159-8 overlapping request still refused server-side", refuse.status === 409 && /already booked/i.test(refuse.json?.message ?? ""), `${refuse.status} ${refuse.json?.message}`);
    const quote = await rider.req("POST", "/api/rent/quote", { carId, startsAt: overlapFrom, endsAt: overlapTo, dateOfBirth: "1990-01-01" });
    check("WO11159-9 quote says unavailable for overlap", quote.json?.available === false, JSON.stringify(quote.json));
    check("WO11159-9a quote rental total is $40.00 for one day", quote.json?.quote?.rentalTotal === 40 && quote.json?.quote?.deposit === 200, JSON.stringify(quote.json?.quote));

    section("Driver assignment hold counts like a rental hold");
    const assignStart = inDays(40);
    const assignEnd = inDays(47);
    await db.query(
      `INSERT INTO driver_car_assignments (car_id, driver_user_id, status, starts_at, ends_at, weeks, weekly_rent)
       VALUES ($1,$2,'assigned',$3,$4,1,'99.00')`,
      [carId, FIXTURES.driver.id, assignStart, assignEnd],
    );
    const withAssign = await rider.req("GET", "/api/rent/cars");
    const assignRow = (withAssign.json ?? []).find((c) => c.id === carId);
    check("WO11159-11 assignment period is in bookedPeriods", assignRow?.bookedPeriods?.some((p) => p.startsAt === new Date(assignStart).toISOString()));
    const assignBrowse = await rider.req("GET", `/api/rent/cars?from=${encodeURIComponent(assignStart)}&to=${encodeURIComponent(new Date(new Date(assignStart).getTime() + 86400_000).toISOString())}`);
    check("WO11159-12 assignment blocks that browse window", (assignBrowse.json ?? []).find((c) => c.id === carId)?.bookedForWindow === true);

    section("Hidden or unqualified cars stay absent");
    const hidden = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "hidden" });
    check("WO11159-10 hidden car not listed", hidden.status === 200 && !(await rider.req("GET", "/api/rent/cars")).json?.some((c) => c.id === carId));
  } finally {
    for (const id of carIds) {
      await db.query("DELETE FROM driver_car_assignments WHERE car_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM rental_bookings WHERE car_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM rental_cars WHERE id=$1", [id]).catch(() => {});
    }
    if (stripeBefore) {
      await db.query(
        "UPDATE users SET stripe_customer_id=$2, stripe_payment_method_id=$3 WHERE id=$1",
        [FIXTURES.rider.id, stripeBefore.stripe_customer_id, stripeBefore.stripe_payment_method_id],
      ).catch(() => {});
    }
  }
}