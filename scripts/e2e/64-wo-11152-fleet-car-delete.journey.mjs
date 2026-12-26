import { Session, check, section, FIXTURES } from "./harness.mjs";

/**
 * Work #11152 — an admin can delete a PG Ride fleet car that was added by
 * mistake, and nothing else.
 *
 * Delete is for a car with no history: no rental booking and no driver
 * assignment on record, whatever their state. A private owner's car is never
 * deleted here. Only an admin may delete. Fictitious cars only; the booking
 * and the assignment are planted straight in the database (no card is charged
 * and no driver is handed a car).
 */
export async function run({ base, db }) {
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const rider = new Session(base); await rider.login(FIXTURES.rider.email);
  const carIds = [];
  const fleetCar = async (plate) => {
    const made = await admin.req("POST", "/api/admin/rental/cars", { make: "TEST", model: "Delete Me", year: 2023, color: "Grey", licensePlate: plate, dailyPrice: "40.00" });
    if (made.json?.id) carIds.push(made.json.id);
    return made;
  };
  const exists = async (id) => (await db.query("SELECT 1 FROM rental_cars WHERE id=$1", [id])).rowCount === 1;
  const inDays = (d) => new Date(Date.now() + d * 86400_000).toISOString();

  try {
    section("A fleet car added by mistake is deleted");
    const mistake = await fleetCar("WO11152A");
    check("the admin adds a fleet car", mistake.status === 200 && mistake.json?.ownerKind === "fleet", `${mistake.status} ${mistake.json?.message ?? ""}`);
    const listedBefore = await admin.req("GET", "/api/admin/rental/cars");
    check("it is on the admin's list", (listedBefore.json ?? []).some((c) => c.id === mistake.json?.id));

    section("Only an admin deletes");
    const byRider = await rider.req("DELETE", `/api/admin/rental/cars/${mistake.json?.id}`);
    check("a rider's delete is refused", byRider.status === 401 || byRider.status === 403, `${byRider.status}`);
    const signedOut = await new Session(base).req("DELETE", `/api/admin/rental/cars/${mistake.json?.id}`);
    check("a signed-out delete is refused", signedOut.status === 401 || signedOut.status === 403, `${signedOut.status}`);
    check("and the car is still there after both", await exists(mistake.json?.id));

    const gone = await admin.req("DELETE", `/api/admin/rental/cars/${mistake.json?.id}`);
    check("the admin's delete succeeds", gone.status === 200 && gone.json?.deleted === true, `${gone.status} ${JSON.stringify(gone.json)}`);
    check("the car's row is gone", !(await exists(mistake.json?.id)));
    const listedAfter = await admin.req("GET", "/api/admin/rental/cars");
    check("and it is off the admin's list", listedAfter.status === 200 && !(listedAfter.json ?? []).some((c) => c.id === mistake.json?.id));
    const again = await admin.req("DELETE", `/api/admin/rental/cars/${mistake.json?.id}`);
    check("deleting it a second time says it is not found", again.status === 404, `${again.status} ${again.json?.message}`);

    section("A car with a rental on record stays");
    const rented = await fleetCar("WO11152B");
    await db.query(
      `INSERT INTO rental_bookings (car_id, renter_id, starts_at, ends_at, days, daily_price, rental_total, deposit, status, licence_number, licence_image_url)
       VALUES ($1, $2, $3, $4, 1, '40.00', '40.00', '250.00', 'cancelled', 'WO11152', '/api/objects/db-upload/00000000-0000-4000-8000-000000011152')`,
      [rented.json?.id, FIXTURES.rider.id, inDays(-20), inDays(-19)],
    );
    const keptRental = await admin.req("DELETE", `/api/admin/rental/cars/${rented.json?.id}`);
    check("a car with one booking, even a cancelled one, is refused with the count", keptRental.status === 409 && /1 rental booking on record/.test(keptRental.json?.message ?? ""), `${keptRental.status} ${keptRental.json?.message}`);
    check("and it is still there", await exists(rented.json?.id));

    section("A car that has been with a driver stays");
    const driven = await fleetCar("WO11152C");
    await db.query(
      `INSERT INTO driver_car_assignments (car_id, driver_user_id, status, starts_at, weeks, ends_at, weekly_rent)
       VALUES ($1, $2, 'returned', $3, 1, $4, '150.00')`,
      [driven.json?.id, FIXTURES.driver.id, inDays(-30), inDays(-23)],
    );
    const keptDriver = await admin.req("DELETE", `/api/admin/rental/cars/${driven.json?.id}`);
    check("a car with a driver assignment on record, even a returned one, is refused with the count", keptDriver.status === 409 && /1 driver assignment on record/.test(keptDriver.json?.message ?? ""), `${keptDriver.status} ${keptDriver.json?.message}`);
    check("and it is still there", await exists(driven.json?.id));

    section("A private owner's car is never deleted here");
    const { rows: [priv] } = await db.query(
      `INSERT INTO rental_cars (make, model, year, color, license_plate, daily_price, owner_kind, owner_user_id, review_status, status, created_by)
       VALUES ('TEST', 'Private', 2022, 'Blue', 'WO11152P', '45.00', 'private', $1, 'pending', 'hidden', $1) RETURNING id`,
      [FIXTURES.rider.id],
    );
    carIds.push(priv.id);
    const keptPrivate = await admin.req("DELETE", `/api/admin/rental/cars/${priv.id}`);
    check("a private car is refused, and the admin is told why", keptPrivate.status === 403 && /Only PG Ride fleet cars can be deleted here/.test(keptPrivate.json?.message ?? ""), `${keptPrivate.status} ${keptPrivate.json?.message}`);
    check("and it is still there", await exists(priv.id));
  } finally {
    if (carIds.length) {
      await db.query("DELETE FROM driver_car_assignments WHERE car_id = ANY($1::varchar[])", [carIds]);
      await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[])", [carIds]);
      await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds]);
    }
  }
}
