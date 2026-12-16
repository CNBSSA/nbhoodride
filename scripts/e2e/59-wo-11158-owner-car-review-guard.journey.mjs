/**
 * WO #11158 / Funnel #837 — private owner car review must not approve incomplete cars.
 * Disposable fictitious journey; proves POST /api/admin/rental/cars/:id/review (reviewOwnerCar).
 */
import { Session, check, section, tinyPng, tinyPdf, FIXTURES } from "./harness.mjs";

export async function run({ base, db, server }) {
  const admin = new Session(base);
  await admin.login(FIXTURES.admin.email);
  const ids = [];
  const carIds = [];
  const tag = `59${Date.now().toString().slice(-6)}`;
  const email = `e2e-59-${tag}@example.com`;
  const upload = async (session, pdf = false) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    return (await session.req("PUT", path, pdf ? tinyPdf() : tinyPng(), { "Content-Type": pdf ? "application/pdf" : "image/png" })).status === 200 ? path : null;
  };
  const inDays = (d) => {
    const t = new Date(Date.now() + d * 86400_000);
    t.setUTCHours(10, 0, 0, 0);
    return t.toISOString();
  };
  const inAYear = inDays(365);

  try {
    section("Incomplete private car: approve is refused, send-back unchanged");
    await admin.req("POST", "/api/auth/signup", {
      email, password: "Str0ng!Pass123", firstName: "Pat", lastName: "Owner", phone: "2405550199", termsAccepted: true, privacyAccepted: true,
    });
    const { rows: [user] } = await db.query("SELECT id FROM users WHERE email=$1", [email]);
    ids.push(user.id);
    await admin.req("POST", `/api/admin/users/${user.id}/approve`, {});
    const owner = new Session(base);
    await owner.login(email, "Str0ng!Pass123");

    const bare = await owner.req("POST", "/api/rent/my-cars", {
      make: "Kia", model: "Soul", year: new Date().getUTCFullYear() - 4, color: "Red", licensePlate: `B${tag}`, dailyPrice: 45,
    });
    const bareId = bare.json?.id;
    carIds.push(bareId);
    check("minimal private car waits hidden for papers check", bare.json?.reviewStatus === "pending" && bare.json?.status === "hidden", JSON.stringify(bare.json));

    const badApprove = await admin.req("POST", `/api/admin/rental/cars/${bareId}/review`, { decision: "approve" });
    const probs = badApprove.json?.problems ?? [];
    check(
      "approve without papers is 409 and names all four missing paper lines",
      badApprove.status === 409 && badApprove.json?.message === "This car cannot be listed yet." && probs.filter((p) => /photo of the/.test(p)).length === 4,
      `${badApprove.status} ${JSON.stringify(probs)}`,
    );
    check("review status stays pending after refused approve", (await db.query("SELECT review_status FROM rental_cars WHERE id=$1", [bareId])).rows[0]?.review_status === "pending");

    check("sending back still needs a note", (await admin.req("POST", `/api/admin/rental/cars/${bareId}/review`, { decision: "reject" })).status === 400);
    const back = await admin.req("POST", `/api/admin/rental/cars/${bareId}/review`, { decision: "reject", note: "Need all four paper photos" });
    check("send-back works with note and hides the car", back.status === 200 && back.json?.reviewStatus === "rejected" && back.json?.status === "hidden", JSON.stringify(back.json));

    section("Complete car: approve returns truthful listing state");
    const photos = [await upload(owner), await upload(owner), await upload(owner), await upload(owner)];
    const papers = {
      registrationDocUrl: await upload(owner, true), insuranceDocUrl: await upload(owner), inspectionDocUrl: await upload(owner, true), ownershipDocUrl: await upload(owner, true),
    };
    const full = await owner.req("POST", "/api/rent/my-cars", {
      make: "Honda", model: "Civic", year: new Date().getUTCFullYear() - 3, color: "Blue", seats: 5, licensePlate: `G${tag}`, vin: "1HGCV1F30LA000059",
      dailyPrice: 55, deposit: 100, milesPerDay: 0, photos, ...papers, inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
      pickupLocation: { lat: 38.9073, lng: -76.7781, address: "12 Elm St, Bowie, MD" },
    });
    const fullId = full.json?.id;
    carIds.push(fullId);

    const earlyApprove = await admin.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "approve" });
    check(
      "approved complete car returns approved review, empty problems, ownerCanListNow false without payout",
      earlyApprove.status === 200 && earlyApprove.json?.reviewStatus === "approved" && (earlyApprove.json?.problems ?? []).length === 0 && earlyApprove.json?.ownerCanListNow === false,
      JSON.stringify({ s: earlyApprove.status, p: earlyApprove.json?.problems, list: earlyApprove.json?.ownerCanListNow }),
    );

    await owner.req("PUT", "/api/rent/owner-payout", { payoutMethod: "zelle", payoutDetails: email });
    const readyApprove = await admin.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "approve" });
    check("re-approve on already-approved car succeeds with ownerCanListNow true", readyApprove.json?.ownerCanListNow === true, JSON.stringify(readyApprove.json));

    const listed = await owner.req("PATCH", `/api/rent/my-cars/${fullId}`, { status: "listed" });
    check("owner lists only when truly listable", listed.status === 200 && listed.json?.status === "listed", JSON.stringify(listed.json?.problems ?? listed.json?.status));

    check("a rider cannot hit the admin review route", (await owner.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "approve" })).status === 403);
  } finally {
    await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[])", [carIds]).catch(() => {});
    await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds]).catch(() => {});
    await db.query("DELETE FROM rental_owner_profiles WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM users WHERE id = ANY($1::varchar[])", [ids]).catch(() => {});
  }
}