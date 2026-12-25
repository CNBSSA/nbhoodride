/**
 * WO #11158 / Funnel #837 — private owner car review must not approve incomplete cars.
 * Disposable fictitious journey; proves POST /api/admin/rental/cars/:id/review (reviewOwnerCar).
 * Fleet review door (proven in server/fleet/routes.ts): POST /api/admin/fleets/:id/cars/:carId/review → reviewFleetCar.
 * Trial balance / s86(4) LPFF / Fidelity Fund: N/A — no ledger postings in this journey.
 */
import { Session, check, section, tinyPng, tinyPdf, FIXTURES } from "./harness.mjs";

const FOUR_PAPER_LINES = [
  "A photo of the registration card is missing.",
  "A photo of the insurance card is missing.",
  "A photo of the inspection certificate is missing.",
  "A photo of the proof of ownership or the owner's permission is missing.",
];
const SEND_BACK_LINE = "PG Ride could not accept the papers; see the note, fix them and send again.";
const FLEET_ORG = "e2e-fleet";

export async function run({ base, db, server }) {
  const admin = new Session(base);
  await admin.login(FIXTURES.admin.email);
  const ids = [];
  const carIds = [];
  const tag = `59${Date.now().toString().slice(-6)}`;
  const email = `e2e-59-${tag}@example.com`;
  const password = "Str0ng!Pass123";
  const owner = new Session(base);
  await owner.csrf();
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
    section("Owner signs up (csrf) and admin approves the person");
    await owner.req("POST", "/api/auth/signup", {
      email, password, firstName: "Pat", lastName: "Owner", phone: "2405550199", termsAccepted: true, privacyAccepted: true,
    });
    const { rows: [user] } = await db.query("SELECT id FROM users WHERE email=$1", [email]);
    ids.push(user.id);
    await admin.req("POST", `/api/admin/users/${user.id}/approve`, {});
    await owner.login(email, password);

    section("Incomplete private car: approve is refused, send-back unchanged");
    const bare = await owner.req("POST", "/api/rent/my-cars", {
      make: "Kia", model: "Soul", year: new Date().getUTCFullYear() - 4, color: "Red", licensePlate: `B${tag}`, dailyPrice: 45,
    });
    const bareId = bare.json?.id;
    carIds.push(bareId);
    check("minimal private car waits hidden for papers check", bare.json?.reviewStatus === "pending" && bare.json?.status === "hidden", JSON.stringify(bare.json));

    const badApprove = await admin.req("POST", `/api/admin/rental/cars/${bareId}/review`, { decision: "approve" });
    const probs = badApprove.json?.problems ?? [];
    check(
      "approve without papers is 409 and names the four exact missing-paper lines",
      badApprove.status === 409 && badApprove.json?.message === "This car cannot be listed yet." && FOUR_PAPER_LINES.every((line) => probs.includes(line)),
      `${badApprove.status} ${JSON.stringify(probs)}`,
    );
    check("review status stays pending after refused approve", (await db.query("SELECT review_status FROM rental_cars WHERE id=$1", [bareId])).rows[0]?.review_status === "pending");

    check("sending back still needs a note", (await admin.req("POST", `/api/admin/rental/cars/${bareId}/review`, { decision: "reject" })).status === 400);
    const backNote = "Need all four paper photos";
    const back = await admin.req("POST", `/api/admin/rental/cars/${bareId}/review`, { decision: "reject", note: backNote });
    check(
      "send-back works with note, rejected review, hidden status and hiddenReason",
      back.status === 200 && back.json?.reviewStatus === "rejected" && back.json?.status === "hidden" && back.json?.reviewNote === backNote && back.json?.hiddenReason === `Sent back by PG Ride: ${backNote}`,
      JSON.stringify({ rs: back.json?.reviewStatus, st: back.json?.status, note: back.json?.reviewNote, hr: back.json?.hiddenReason }),
    );

    section("Complete car: truthful approve, payout gate, list with exact prices");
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
    check("created car carries $55.00 daily and $100.00 deposit", full.json?.dailyPrice === "55.00" && full.json?.deposit === "100.00", JSON.stringify({ d: full.json?.dailyPrice, dep: full.json?.deposit }));

    const earlyApprove = await admin.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "approve" });
    check(
      "approved complete car returns approved review, empty problems, ownerCanListNow false without payout",
      earlyApprove.status === 200 && earlyApprove.json?.reviewStatus === "approved" && (earlyApprove.json?.problems ?? []).length === 0 && earlyApprove.json?.ownerCanListNow === false,
      JSON.stringify({ s: earlyApprove.status, p: earlyApprove.json?.problems, list: earlyApprove.json?.ownerCanListNow }),
    );
    check(
      "early approve leaves car hidden with reviewNote null and hiddenReason null exactly",
      earlyApprove.json?.status === "hidden" && earlyApprove.json?.reviewNote === null && earlyApprove.json?.hiddenReason === null,
      JSON.stringify({ st: earlyApprove.json?.status, note: earlyApprove.json?.reviewNote, hr: earlyApprove.json?.hiddenReason }),
    );

    const listNoPayout = await owner.req("PATCH", `/api/rent/my-cars/${fullId}`, { status: "listed" });
    check(
      "listing before payout is refused even after papers are approved",
      listNoPayout.status === 409 && /how you want to be paid/.test(listNoPayout.json?.message ?? ""),
      JSON.stringify(listNoPayout.json),
    );

    const rejectNote = "Re-check insurance glare";
    const rejectFull = await admin.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "reject", note: rejectNote });
    check(
      "send-back on a complete car hides it with exact reviewNote and hiddenReason",
      rejectFull.status === 200 && rejectFull.json?.reviewStatus === "rejected" && rejectFull.json?.status === "hidden" && rejectFull.json?.reviewNote === rejectNote && rejectFull.json?.hiddenReason === `Sent back by PG Ride: ${rejectNote}`,
      JSON.stringify(rejectFull.json),
    );
    // The payout method goes on file here, before the owner tries to list the
    // sent-back car: with none on file that attempt is refused for the payout,
    // and never reaches the reason this check is about.
    await owner.req("PUT", "/api/rent/owner-payout", { payoutMethod: "zelle", payoutDetails: email });
    const listRejected = await owner.req("PATCH", `/api/rent/my-cars/${fullId}`, { status: "listed" });
    check(
      "a rejected complete car cannot be listed until PG Ride accepts again",
      listRejected.status === 409 && (listRejected.json?.problems ?? []).some((p) => /could not accept the papers/.test(p)),
      JSON.stringify(listRejected.json?.problems ?? listRejected.json),
    );

    const directReapprove = await admin.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "approve" });
    check(
      "direct approve on rejected complete car is 409 naming the send-back line only",
      directReapprove.status === 409 && directReapprove.json?.message === "This car cannot be listed yet." && (directReapprove.json?.problems ?? []).length === 1 && directReapprove.json?.problems[0] === SEND_BACK_LINE,
      `${directReapprove.status} ${JSON.stringify(directReapprove.json?.problems)}`,
    );

    const newInsurance = await upload(owner);
    const fixPapers = await owner.req("PATCH", `/api/rent/my-cars/${fullId}`, { insuranceDocUrl: newInsurance });
    check(
      "owner changing a reviewed field returns the car to pending via updateCar",
      fixPapers.status === 200 && fixPapers.json?.reviewStatus === "pending" && fixPapers.json?.reviewNote === null,
      JSON.stringify({ rs: fixPapers.json?.reviewStatus, note: fixPapers.json?.reviewNote }),
    );

    const readyApprove = await admin.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "approve" });
    check(
      "approve after owner fixed papers returns ownerCanListNow true with approved and empty problems",
      readyApprove.status === 200 && readyApprove.json?.reviewStatus === "approved" && readyApprove.json?.ownerCanListNow === true && (readyApprove.json?.problems ?? []).length === 0,
      JSON.stringify(readyApprove.json),
    );
    check(
      "ready approve leaves car hidden with reviewNote null and hiddenReason null exactly",
      readyApprove.json?.status === "hidden" && readyApprove.json?.reviewNote === null && readyApprove.json?.hiddenReason === null,
      JSON.stringify({ st: readyApprove.json?.status, note: readyApprove.json?.reviewNote, hr: readyApprove.json?.hiddenReason }),
    );

    const listed = await owner.req("PATCH", `/api/rent/my-cars/${fullId}`, { status: "listed" });
    check(
      "owner lists when qualified and still shows $55.00 / $100.00",
      listed.status === 200 && listed.json?.status === "listed" && listed.json?.dailyPrice === "55.00" && listed.json?.deposit === "100.00",
      JSON.stringify(listed.json?.problems ?? listed.json),
    );

    section("Wrong doors: owner 403, fleet review 404 (#11346 must not leak)");
    check("a rider cannot hit the admin review route", (await owner.req("POST", `/api/admin/rental/cars/${fullId}/review`, { decision: "approve" })).status === 403);
    const fleetWrong = await admin.req("POST", `/api/admin/fleets/${FLEET_ORG}/cars/${fullId}/review`, { decision: "approve" });
    check(
      "a private rental car id is not found on the fleet car review door (reviewFleetCar)",
      fleetWrong.status === 404 && (fleetWrong.json?.message ?? "").includes("Car not found"),
      `${fleetWrong.status} ${fleetWrong.json?.message ?? ""}`,
    );
  } finally {
    await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[])", [carIds]).catch(() => {});
    await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds]).catch(() => {});
    await db.query("DELETE FROM rental_owner_profiles WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
    await db.query("DELETE FROM users WHERE id = ANY($1::varchar[])", [ids]).catch(() => {});
  }
}