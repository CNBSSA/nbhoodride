import { Session, check, section, FIXTURES, serverLog, tinyPng, tinyPdf } from "./harness.mjs";

/**
 * WO #11156 — Send to PG Ride to check must refuse a private car until it has
 * at least four distinct car photos and all four papers. Server is authoritative;
 * refusal must not insert or page ops. Fleet car creation is unchanged.
 */
export async function run({ base, db, server }) {
  const admin = new Session(base);
  await admin.login(FIXTURES.admin.email);
  const owner = new Session(base);
  await owner.csrf();
  const email = `e2e-wo11156-${Date.now()}@example.com`;
  const ids = [];
  const upload = async (session, pdf = false) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    return (await session.req("PUT", path, pdf ? tinyPdf() : tinyPng(), { "Content-Type": pdf ? "application/pdf" : "image/png" })).status === 200 ? path : null;
  };
  const logShows = async (re) => {
    for (let i = 0; i < 25; i++) {
      if (re.test(serverLog(server))) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  };
  const bare = {
    make: "Toyota",
    model: "Corolla",
    year: new Date().getUTCFullYear() - 4,
    color: "Silver",
    licensePlate: `W56${String(Date.now()).slice(-4)}`,
    dailyPrice: 55,
  };
  const inAYear = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);

  try {
    section("Private owner: incomplete send refused by name");
    await owner.req("POST", "/api/auth/signup", {
      email,
      password: "Str0ng!Pass123",
      firstName: "W56",
      lastName: "Owner",
      phone: "2405550199",
      termsAccepted: true,
      privacyAccepted: true,
    });
    const { rows: [user] } = await db.query("SELECT id FROM users WHERE email=$1", [email]);
    ids.push(user.id);
    await admin.req("POST", `/api/admin/users/${user.id}/approve`, {});
    await owner.login(email, "Str0ng!Pass123");

    const beforeCount = Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n);
    const empty = await owner.req("POST", "/api/rent/my-cars", bare);
    check(
      "WO11156 empty photos and papers: HTTP 400",
      empty.status === 400,
      `${empty.status} ${JSON.stringify(empty.json)}`,
    );
    const probs = empty.json?.problems ?? [];
    check("WO11156 names five gaps", probs.length === 5, JSON.stringify(probs));
    check("WO11156 names photo threshold", probs.some((p) => /At least 4 photos/.test(p)));
    check("WO11156 names registration card", probs.some((p) => /registration card/.test(p)));
    check("WO11156 names insurance card", probs.some((p) => /insurance card/.test(p)));
    check("WO11156 names inspection certificate", probs.some((p) => /inspection certificate/.test(p)));
    check("WO11156 names proof of ownership", probs.some((p) => /proof of ownership/.test(p)));
    const afterCount = Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n);
    check("WO11156 refusal creates no car row", afterCount === beforeCount, `${beforeCount} -> ${afterCount}`);
    check("WO11156 refusal sends no ops alert", !(await logShows(/A private car to check/)));

    const p1 = await upload(owner);
    const threeDup = await owner.req("POST", "/api/rent/my-cars", { ...bare, photos: [p1, p1, p1] });
    check("WO11156 three duplicate photos refused", threeDup.status === 400 && /At least 4 photos/.test(threeDup.json?.problems?.join(" ") ?? ""), JSON.stringify(threeDup.json));

    const photos = [await upload(owner), await upload(owner), await upload(owner), await upload(owner)];
    const papers = {
      registrationDocUrl: await upload(owner, true),
      insuranceDocUrl: await upload(owner),
      inspectionDocUrl: await upload(owner, true),
      ownershipDocUrl: await upload(owner, true),
    };
    const noReg = await owner.req("POST", "/api/rent/my-cars", { ...bare, photos, ...papers, registrationDocUrl: "" });
    check("WO11156 missing registration alone", noReg.status === 400 && (noReg.json?.problems ?? []).some((p) => /registration card/.test(p)), JSON.stringify(noReg.json));

    const stranger = new Session(base);
    await stranger.login(FIXTURES.driver.email);
    const stolen = await owner.req("POST", "/api/rent/my-cars", {
      ...bare,
      licensePlate: `W57${String(Date.now()).slice(-4)}`,
      photos: [await upload(stranger)],
      registrationDocUrl: papers.registrationDocUrl,
    });
    check("WO11156 foreign photo still refused by verification", stolen.status === 403 || stolen.status === 400, `${stolen.status} ${stolen.json?.message}`);

    section("Complete private specimen pending/hidden; fleet neighbour unchanged");
    const plate = `W58${String(Date.now()).slice(-4)}`;
    const made = await owner.req("POST", "/api/rent/my-cars", {
      ...bare,
      licensePlate: plate,
      seats: 5,
      vin: "4T1B11HK5JU000001",
      deposit: 250,
      milesPerDay: 150,
      photos,
      ...papers,
      inspectionExpires: inAYear,
      registrationExpires: inAYear,
      insuranceExpires: inAYear,
      pickupLocation: { lat: 38.9073, lng: -76.7781, address: "12 Elm St, Bowie, MD" },
    });
    check(
      "WO11156 complete car is private pending hidden",
      made.status === 200 && made.json?.ownerKind === "private" && made.json?.reviewStatus === "pending" && made.json?.status === "hidden",
      JSON.stringify(made.json),
    );
    check("WO11156 complete car pages ops", await logShows(/A private car to check/));

    const fleetBare = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Ford",
      model: "Focus",
      year: new Date().getUTCFullYear() - 5,
      color: "White",
      licensePlate: `FLT${String(Date.now()).slice(-4)}`,
      dailyPrice: 45,
    });
    check("WO11156 fleet create unchanged (still accepts core fields only)", fleetBare.status === 200 && fleetBare.json?.ownerKind === "fleet", `${fleetBare.status}`);
  } finally {
    if (ids.length) await db.query("DELETE FROM rental_cars WHERE owner_user_id = ANY($1)", [ids]);
    await db.query("DELETE FROM users WHERE id = ANY($1)", [ids]);
  }
}