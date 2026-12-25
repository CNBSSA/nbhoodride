import { Session, check, section, FIXTURES, serverLog, tinyPng, tinyPdf } from "./harness.mjs";

/**
 * WO #11156 — Send to PG Ride to check must refuse a private car until it has
 * at least four distinct car photos and all four papers. Server is authoritative;
 * refusal must not insert or page ops. Fleet car creation is unchanged.
 *
 * opsAlert is fire-and-forget: refusal checks poll a fresh log slice after a
 * bounded quiet window; the complete-car check polls the live log to deadline.
 */
export async function run({ base, db, server }) {
  const admin = new Session(base);
  await admin.login(FIXTURES.admin.email);
  const owner = new Session(base);
  await owner.csrf();
  const email = `e2e-wo11156-${Date.now()}@example.com`;
  const userIds = [];
  const carIds = [];
  const objectIds = [];

  const markLog = () => serverLog(server).length;
  const logSince = (from) => serverLog(server).slice(from);
  const privateCheckLines = (chunk) => chunk.match(/\[ops-alert\][^\n]*🔑 A private car to check[^\n]*/g) ?? [];
  const alertsNamingPlate = (chunk, plate) => privateCheckLines(chunk).filter((line) => line.includes(plate));

  /** Wait for async opsAlert lines to settle so a refusal is not judged too early. */
  const settleOpsQuiet = (ms = 2000) => new Promise((r) => setTimeout(r, ms));

  /** Poll a fresh log slice until predicate holds or deadline (complete-car alert). */
  const waitForLog = async (from, predicate, deadlineMs = 8000) => {
    const deadline = Date.now() + deadlineMs;
    while (Date.now() < deadline) {
      const chunk = logSince(from);
      if (predicate(chunk)) return chunk;
      await new Promise((r) => setTimeout(r, 200));
    }
    return logSince(from);
  };

  const upload = async (session, pdf = false) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    const put = await session.req("PUT", path, pdf ? tinyPdf() : tinyPng(), { "Content-Type": pdf ? "application/pdf" : "image/png" });
    if (put.status !== 200) return null;
    const id = path.match(/\/api\/objects\/db-upload\/([0-9a-f-]{36})/i)?.[1];
    if (id) objectIds.push(id);
    return path;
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
    userIds.push(user.id);
    await admin.req("POST", `/api/admin/users/${user.id}/approve`, {});
    await owner.login(email, "Str0ng!Pass123");

    const beforeCount = Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n);
    const logEmpty = markLog();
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
    await settleOpsQuiet();
    check(
      "WO11156 refusal sends no ops alert",
      privateCheckLines(logSince(logEmpty)).length === 0,
      `${privateCheckLines(logSince(logEmpty)).length} new private-check alert(s)`,
    );

    const p1 = await upload(owner);
    const logDup = markLog();
    const threeDup = await owner.req("POST", "/api/rent/my-cars", { ...bare, licensePlate: `W56D${String(Date.now()).slice(-3)}`, photos: [p1, p1, p1] });
    check(
      "WO11156 three duplicate photos refused",
      threeDup.status === 400 && /At least 4 photos/.test(threeDup.json?.problems?.join(" ") ?? ""),
      JSON.stringify(threeDup.json),
    );
    await settleOpsQuiet();
    check("WO11156 dup attempt sends no ops alert", privateCheckLines(logSince(logDup)).length === 0);

    const photos = [await upload(owner), await upload(owner), await upload(owner), await upload(owner)];
    const papers = {
      registrationDocUrl: await upload(owner, true),
      insuranceDocUrl: await upload(owner),
      inspectionDocUrl: await upload(owner, true),
      ownershipDocUrl: await upload(owner, true),
    };
    const logNoReg = markLog();
    const noReg = await owner.req("POST", "/api/rent/my-cars", { ...bare, licensePlate: `W56R${String(Date.now()).slice(-3)}`, photos, ...papers, registrationDocUrl: "" });
    check(
      "WO11156 missing registration alone",
      noReg.status === 400 && (noReg.json?.problems ?? []).some((p) => /registration card/.test(p)),
      JSON.stringify(noReg.json),
    );
    await settleOpsQuiet();
    check("WO11156 missing registration sends no ops alert", privateCheckLines(logSince(logNoReg)).length === 0);

    const stranger = new Session(base);
    await stranger.login(FIXTURES.driver.email);
    const foreignPhotoPlate = `W56F${String(Date.now()).slice(-3)}`;
    const logForeignPhoto = markLog();
    const carsBeforeForeignPhoto = Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n);
    const foreignPhoto = await owner.req("POST", "/api/rent/my-cars", {
      ...bare,
      licensePlate: foreignPhotoPlate,
      photos: [await upload(stranger)],
      registrationDocUrl: papers.registrationDocUrl,
    });
    check(
      "WO11156 foreign photo: HTTP 403",
      foreignPhoto.status === 403,
      `${foreignPhoto.status} ${JSON.stringify(foreignPhoto.json)}`,
    );
    check(
      "WO11156 foreign photo: not-yours message",
      /not yours/i.test(foreignPhoto.json?.message ?? ""),
      foreignPhoto.json?.message ?? "",
    );
    check(
      "WO11156 foreign photo creates no car row",
      Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n) === carsBeforeForeignPhoto,
    );
    await settleOpsQuiet();
    check("WO11156 foreign photo sends no ops alert", privateCheckLines(logSince(logForeignPhoto)).length === 0);

    const foreignRegPlate = `W56P${String(Date.now()).slice(-3)}`;
    const logForeignPaper = markLog();
    const carsBeforeForeignPaper = Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n);
    const foreignPaper = await owner.req("POST", "/api/rent/my-cars", {
      ...bare,
      licensePlate: foreignRegPlate,
      photos,
      registrationDocUrl: await upload(stranger, true),
      insuranceDocUrl: papers.insuranceDocUrl,
      inspectionDocUrl: papers.inspectionDocUrl,
      ownershipDocUrl: papers.ownershipDocUrl,
    });
    check("WO11156 foreign registration doc: HTTP 403", foreignPaper.status === 403, `${foreignPaper.status}`);
    check("WO11156 foreign registration doc: not-yours message", /not yours/i.test(foreignPaper.json?.message ?? ""));
    check(
      "WO11156 foreign paper creates no car row",
      Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n) === carsBeforeForeignPaper,
    );
    await settleOpsQuiet();
    check("WO11156 foreign paper sends no ops alert", privateCheckLines(logSince(logForeignPaper)).length === 0);

    const wrongPaperPlate = `W56W${String(Date.now()).slice(-3)}`;
    const logWrongPaper = markLog();
    const wrongPaper = await owner.req("POST", "/api/rent/my-cars", {
      ...bare,
      licensePlate: wrongPaperPlate,
      photos,
      ...papers,
      registrationDocUrl: "https://evil.example/not-pgride.jpg",
    });
    check("WO11156 wrong registration path refused", wrongPaper.status === 400 && /not a file PG Ride uploaded/i.test(wrongPaper.json?.message ?? ""), JSON.stringify(wrongPaper.json));
    await settleOpsQuiet();
    check("WO11156 wrong paper sends no ops alert", privateCheckLines(logSince(logWrongPaper)).length === 0);

    const pdfAsPhotoPlate = `W56Y${String(Date.now()).slice(-3)}`;
    const logWrongType = markLog();
    const carsBeforeWrongType = Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n);
    const pdfPath = await upload(owner, true);
    const threePng = [await upload(owner), await upload(owner), await upload(owner)];
    const wrongTypePhoto = await owner.req("POST", "/api/rent/my-cars", {
      ...bare,
      licensePlate: pdfAsPhotoPlate,
      photos: [...threePng, pdfPath],
      ...papers,
    });
    check(
      "WO11156 owner PDF used as car photo refused",
      wrongTypePhoto.status === 400 && /must be a photo/i.test(wrongTypePhoto.json?.message ?? ""),
      `${wrongTypePhoto.status} ${JSON.stringify(wrongTypePhoto.json)}`,
    );
    check(
      "WO11156 wrong-type photo creates no car row",
      Number((await db.query("SELECT COUNT(*)::int AS n FROM rental_cars WHERE owner_user_id=$1", [user.id])).rows[0].n) === carsBeforeWrongType,
    );
    await settleOpsQuiet();
    check("WO11156 wrong-type photo sends no ops alert", privateCheckLines(logSince(logWrongType)).length === 0);

    section("Complete private specimen pending/hidden; fleet neighbour unchanged");
    const plate = `W58${String(Date.now()).slice(-4)}`;
    const logComplete = markLog();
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
    if (made.json?.id) carIds.push(made.json.id);
    check(
      "WO11156 complete car is private pending hidden",
      made.status === 200 && made.json?.ownerKind === "private" && made.json?.reviewStatus === "pending" && made.json?.status === "hidden",
      JSON.stringify(made.json),
    );
    check("WO11156 complete daily price to cent", made.json?.dailyPrice === "55.00", String(made.json?.dailyPrice));
    check("WO11156 complete deposit to cent", made.json?.deposit === "250.00", String(made.json?.deposit));
    const completeChunk = await waitForLog(
      logComplete,
      (chunk) => alertsNamingPlate(chunk, plate).length === 1,
    );
    check(
      "WO11156 complete car pages ops naming this plate",
      /🔑 A private car to check/.test(completeChunk) && alertsNamingPlate(completeChunk, plate).length === 1,
      `alerts for plate: ${alertsNamingPlate(completeChunk, plate).length}`,
    );

    const fleetBare = await admin.req("POST", "/api/admin/rental/cars", {
      make: "Ford",
      model: "Focus",
      year: new Date().getUTCFullYear() - 5,
      color: "White",
      licensePlate: `FLT${String(Date.now()).slice(-4)}`,
      dailyPrice: 45,
    });
    if (fleetBare.json?.id) carIds.push(fleetBare.json.id);
    check("WO11156 fleet create unchanged (still accepts core fields only)", fleetBare.status === 200 && fleetBare.json?.ownerKind === "fleet", `${fleetBare.status}`);
  } finally {
    if (carIds.length) {
      await db.query("DELETE FROM rental_bookings WHERE car_id = ANY($1::varchar[])", [carIds]);
      await db.query("DELETE FROM rental_cars WHERE id = ANY($1::varchar[])", [carIds]);
    }
    if (userIds.length) {
      await db.query("DELETE FROM rental_cars WHERE owner_user_id = ANY($1::varchar[])", [userIds]);
      await db.query("DELETE FROM rental_owner_profiles WHERE user_id = ANY($1::varchar[])", [userIds]);
    }
    if (objectIds.length) {
      await db.query("DELETE FROM stored_objects WHERE id = ANY($1::varchar[])", [objectIds]);
    }
    // The accounts stay, as in every other journey: a user who was given the
    // welcome credit has a ledger row, and the wallet ledger is never deleted.
  }
}