import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Session, check, section, FIXTURES, tinyPng, tinyPdf } from "./harness.mjs";

/**
 * WO #11157 — a private owner can complete photos and papers on a car already
 * sent for review (UI edit doorway + existing PATCH /api/rent/my-cars/:id).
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
  const upload = async (session, pdf = false) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    return (await session.req("PUT", path, pdf ? tinyPdf() : tinyPng(), { "Content-Type": pdf ? "application/pdf" : "image/png" })).status === 200 ? path : null;
  };
  const inDays = (d) => {
    const t = new Date(Date.now() + d * 86400_000);
    t.setUTCHours(10, 0, 0, 0);
    return t.toISOString().slice(0, 10);
  };
  const inAYear = inDays(365);
  const myCarsSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../client/src/components/rental/MyCars.tsx"), "utf8");

  try {
    section("UI: owner edit doorway on My cars (WO #11157)");
    check("My cars exposes Edit car and save-edit test ids", /button-owner-edit-car/.test(myCarsSrc) && /form-owner-car-edit/.test(myCarsSrc) && /button-owner-save-car-edit/.test(myCarsSrc));

    section("Owner signs up and sends an incomplete private car");
    await owner.req("POST", "/api/auth/signup", { email, password: "Str0ng!Pass123", firstName: "Pat", lastName: "Owner", phone: "2405550199", termsAccepted: true, privacyAccepted: true });
    const { rows: [user] } = await db.query("SELECT id FROM users WHERE email=$1", [email]);
    ids.push(user.id);
    await admin.req("POST", `/api/admin/users/${user.id}/approve`, {});
    await owner.login(email, "Str0ng!Pass123");
    const price = "55.55";
    const deposit = "250.00";
    const made = await owner.req("POST", "/api/rent/my-cars", {
      make: "Toyota", model: "Corolla", year: new Date().getUTCFullYear() - 4, color: "Silver", seats: 5, licensePlate: "WO11157",
      vin: "", dailyPrice: price, deposit, milesPerDay: 150, photos: [], registrationDocUrl: "", insuranceDocUrl: "", inspectionDocUrl: "", ownershipDocUrl: "",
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
    check("after completion qualification problems are cleared", listed?.problems?.length === 0, JSON.stringify(listed?.problems));
    check("money fields round-trip to the cent unchanged", listed?.dailyPrice === price && listed?.deposit === deposit, JSON.stringify({ dailyPrice: listed?.dailyPrice, deposit: listed?.deposit }));

    section("Safeguards: ownership, foreign uploads, review state");
    check("a stranger cannot edit the owner's car", (await stranger.req("PATCH", `/api/rent/my-cars/${carId}`, { dailyPrice: 1 })).status === 404);
    const strangerDoc = await upload(stranger, true);
    check("a foreign document upload is refused", (await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { registrationDocUrl: strangerDoc })).status === 403);
    await owner.req("PUT", "/api/rent/owner-payout", { payoutMethod: "zelle", payoutDetails: "owner@example.com" });
    await admin.req("POST", `/api/admin/rental/cars/${carId}/review`, { decision: "approve" });
    const approved = (await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === carId);
    check("PG Ride approval is on file", approved?.reviewStatus === "approved");
    const recolor = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { color: "Blue" });
    check("a non-reviewed field edit does not reset review", recolor.json?.reviewStatus === "approved" && recolor.json?.color === "Blue");
    const replate = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { licensePlate: "WO11158" });
    check("a reviewed-field change returns the car to pending", replate.json?.reviewStatus === "pending" && replate.json?.reviewNote === null);

    section("Collected rental still blocks reviewed-field edits");
    await admin.req("POST", `/api/admin/rental/cars/${carId}/review`, { decision: "approve" });
    await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { status: "listed" });
    const { rows: [renterRow] } = await db.query("SELECT id FROM users WHERE email=$1", [FIXTURES.rider.email]);
    const { rows: [carRow] } = await db.query("SELECT id FROM rental_cars WHERE id=$1", [carId]);
    const starts = new Date(Date.now() + 86400_000);
    const ends = new Date(Date.now() + 3 * 86400_000);
    const { rows: [booking] } = await db.query(
      `INSERT INTO rental_bookings (id, car_id, renter_id, status, starts_at, ends_at, days, daily_price, rental_total, deposit, miles_allowed, licence_number, licence_image_url, collected_at)
       VALUES (gen_random_uuid(), $1, $2, 'collected', $3, $4, 2, '55.55', '111.00', '250.00', 300, 'D123', '/api/objects/db-upload/00000000-0000-4000-8000-000000000001', NOW())
       RETURNING id`,
      [carRow.id, renterRow.id, starts, ends],
    );
    const blocked = await owner.req("PATCH", `/api/rent/my-cars/${carId}`, { make: "Honda" });
    check("reviewed-field edit is refused while the car is out", blocked.status === 409 && /out on a rental/.test(blocked.json?.message ?? ""), JSON.stringify(blocked.json));
    await db.query("DELETE FROM rental_bookings WHERE id=$1", [booking.id]);
  } finally {
    for (const id of carIds) await db.query("DELETE FROM rental_bookings WHERE car_id=$1", [id]).catch(() => {});
    for (const id of carIds) await db.query("DELETE FROM rental_cars WHERE id=$1", [id]).catch(() => {});
    for (const id of ids) {
      await db.query("DELETE FROM rental_owner_profiles WHERE user_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM users WHERE id=$1", [id]).catch(() => {});
    }
  }
}