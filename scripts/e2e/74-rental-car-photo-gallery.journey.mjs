import {
  Session, check, section, FIXTURES,
  tinyPng, tinyJpeg, tinyGif, tinyWebp, tinyHeicSignature, tinyPdf,
} from "./harness.mjs";

const HEIC_FALLBACK_EXACT = "HEIC photo — stored on PG Ride; this browser could not display it.";
const money = (n) => `$${Number(n).toFixed(2)}`;

const { rentalGalleryEntries, rentalGalleryIsEmpty, rentalGalleryHasNavigation } = await import("../../shared/rentalGallery.ts");
const { sniffUploadKind } = await import("../../shared/uploadTypes.ts");

function cookiesToPlaywright(session) {
  return [...session.jar.entries()].map(([name, value]) => ({
    name, value: decodeURIComponent(value), domain: "127.0.0.1", path: "/",
  }));
}

async function visibleSlide(page, carId) {
  const counter = await page.locator(`#rent-gallery-counter-${carId}`).textContent();
  const m = counter?.match(/Photo (\d+) of (\d+)/);
  return m ? { index: Number(m[1]), total: Number(m[2]) } : null;
}

function dialogOf(page, carId) {
  return page.locator(`[data-testid="dialog-rent-car-photos-${carId}"]`);
}

function slideImg(page, carId, index, total) {
  return dialogOf(page, carId).locator(`[data-testid="img-rent-car-photo-slide-${carId}-${index}-of-${total}"]`);
}

function slideFallback(page, carId, index, total) {
  return dialogOf(page, carId).locator(`[data-testid="rent-photo-fallback-slide-${carId}-${index}-of-${total}"]`);
}

async function assertCurrentSlide(page, carId, expectIndex, total, { mustDecode, mustFallback, label }) {
  const slide = await visibleSlide(page, carId);
  check(`${label}: counter is photo ${expectIndex} of ${total}`, slide?.index === expectIndex && slide?.total === total, await counterText(page, carId));
  const img = slideImg(page, carId, expectIndex, total);
  const fallback = slideFallback(page, carId, expectIndex, total);
  if (mustDecode) {
    await img.waitFor({ state: "attached", timeout: 8000 });
    const nw = await img.evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)).catch(() => 0);
    const complete = await img.evaluate((el) => el instanceof HTMLImageElement && el.complete).catch(() => false);
    check(`${label}: image decodes (naturalWidth>0)`, nw > 0 && complete, `naturalWidth=${nw} complete=${complete}`);
    check(`${label}: no slide fallback overlay while decoded`, (await fallback.count()) === 0 || !(await fallback.isVisible()));
  }
  if (mustFallback) {
    await fallback.waitFor({ state: "visible", timeout: 8000 });
    const words = (await fallback.textContent())?.trim() ?? "";
    check(`${label}: named fallback is visible`, words.length > 0, words);
    check(`${label}: fallback names HEIC exactly`, words === HEIC_FALLBACK_EXACT, words);
  }
}

async function counterText(page, carId) {
  return (await page.locator(`#rent-gallery-counter-${carId}`).textContent()) ?? "";
}

/**
 * WO #11374: listed rental cars expose every marketing photo on /rent (gallery +
 * API) and only while listed; papers, licence and handover photos stay private.
 */
export async function run({ base, db, server }) {
  const admin = new Session(base);
  const adminLogin = await admin.login(FIXTURES.admin.email);
  check("admin fixture login succeeds", adminLogin.status === 200, `${adminLogin.status}`);
  const rider = new Session(base);
  const riderLogin = await rider.login(FIXTURES.rider.email);
  check("rider fixture login succeeds", riderLogin.status === 200, `${riderLogin.status}`);
  const driver = new Session(base);
  const driverLogin = await driver.login(FIXTURES.driver.email);
  check("driver fixture login succeeds", driverLogin.status === 200, `${driverLogin.status}`);
  const visitor = new Session(base);

  const heicSignatureOnly = tinyHeicSignature();
  check("HEIC specimen is honest signature-only bytes", heicSignatureOnly.length >= 16, String(heicSignatureOnly.length));
  check("HEIC signature-only specimen sniffs as image/heic (ftyp)", sniffUploadKind(new Uint8Array(heicSignatureOnly)) === "image/heic", sniffUploadKind(new Uint8Array(heicSignatureOnly)) ?? "null");

  const contentOf = { jpeg: tinyJpeg(), png: tinyPng(), gif: tinyGif(), webp: tinyWebp(), heic: heicSignatureOnly, pdf: tinyPdf() };
  const typeOf = {
    jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", heic: "image/heic", pdf: "application/pdf",
  };

  const upload = async (session, kind) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    if (up.status !== 200) return null;
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    const put = await session.req("PUT", path, contentOf[kind], { "Content-Type": typeOf[kind] });
    return put.status === 200 ? { path, kind, postStatus: up.status, putStatus: put.status } : null;
  };

  const objectIdFromPath = (path) => {
    const m = /\/api\/objects\/db-upload\/([0-9a-f-]{36})$/i.exec(path ?? "");
    return m?.[1] ?? null;
  };

  const inDays = (d, h = 10) => {
    const t = new Date(Date.now() + d * 86400_000);
    t.setUTCHours(h, 0, 0, 0);
    return t.toISOString();
  };
  const inAYear = inDays(365);
  const galleryFrom = inDays(5);
  const galleryTo = inDays(7);
  const handoverFrom = inDays(55);
  const handoverTo = inDays(57);
  const localFrom = new Date(galleryFrom).toISOString().slice(0, 16);
  const localTo = new Date(galleryTo).toISOString().slice(0, 16);

  section("TEST car — every accepted marketing format on the list");
  const bare = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "Gallery", year: new Date().getUTCFullYear() - 2, color: "Silver",
    licensePlate: "WO11374", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
  });
  const carId = bare.json?.id;
  check("admin creates the fictitious TEST fleet car hidden", bare.status === 200 && bare.json?.status === "hidden" && carId, JSON.stringify(bare.json));
  const marketing = await Promise.all(["jpeg", "png", "gif", "webp", "heic"].map((k) => upload(admin, k)));
  check("five marketing photos upload in JPEG, PNG, GIF, WebP and HEIC signature-only", marketing.every(Boolean), marketing.map((x) => x?.kind).join(","));

  const regDoc = await upload(admin, "pdf");
  const insDoc = await upload(admin, "pdf");
  const inspDoc = await upload(admin, "pdf");
  const ownDoc = await upload(admin, "pdf");
  check("fleet registration paper upload POST and PUT succeed with store path", regDoc?.postStatus === 200 && regDoc?.putStatus === 200 && Boolean(regDoc?.path), regDoc?.path ?? "null");
  check("fleet insurance paper upload POST and PUT succeed with store path", insDoc?.postStatus === 200 && insDoc?.putStatus === 200 && Boolean(insDoc?.path), insDoc?.path ?? "null");
  check("fleet inspection paper upload POST and PUT succeed with store path", inspDoc?.postStatus === 200 && inspDoc?.putStatus === 200 && Boolean(inspDoc?.path), inspDoc?.path ?? "null");
  check("fleet ownership paper upload POST and PUT succeed with store path", ownDoc?.postStatus === 200 && ownDoc?.putStatus === 200 && Boolean(ownDoc?.path), ownDoc?.path ?? "null");
  const regHead = await admin.head(regDoc.path);
  check("registration paper is application/pdf on the store", regHead.status === 200 && regHead.type === "application/pdf", `${regHead.status} ${regHead.type}`);
  const listed = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, {
    vin: "WH11374GALLERY001",
    photos: marketing.map((m) => m.path),
    registrationDocUrl: regDoc.path,
    insuranceDocUrl: insDoc.path,
    inspectionDocUrl: inspDoc.path,
    ownershipDocUrl: ownDoc.path,
    status: "listed",
    inspectionExpires: inAYear,
    registrationExpires: inAYear,
    insuranceExpires: inAYear,
    pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
  });
  check("TEST car lists with all formats", listed.status === 200 && listed.json?.status === "listed", JSON.stringify(listed.json?.problems ?? listed.json));
  const heicUploaded = marketing[4];
  const heicHeadListed = await visitor.head(heicUploaded.path);
  check("listed HEIC marketing photo HEAD after list serves image/heic", heicHeadListed.status === 200 && /image\/heic/i.test(heicHeadListed.type ?? ""), `${heicHeadListed.status} ${heicHeadListed.type}`);
  const adminCar = (await admin.req("GET", "/api/admin/rental/cars")).json?.find((c) => c.id === carId);
  check("admin fleet row status is listed", adminCar?.status === "listed", JSON.stringify(adminCar?.status));

  for (const { path, kind } of marketing) {
    const head = await visitor.head(path);
    check(`marketing ${kind} is served as image not PDF`, head.status === 200 && /^image\//i.test(head.type ?? "") && head.type !== "application/pdf", `${head.status} ${head.type}`);
  }

  const list = await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(galleryFrom)}&to=${encodeURIComponent(galleryTo)}`);
  const row = (list.json ?? []).find((c) => c.id === carId);
  check("public list returns every marketing photo path", list.status === 200 && row?.photos?.length === 5, JSON.stringify(row?.photos?.length));
  check("public list never carries papers or plate", row && !("registrationDocUrl" in row) && !("licensePlate" in row) && !("vin" in row), JSON.stringify(Object.keys(row ?? {})));

  section("Privacy wall — listed marketing only");
  for (const { path, kind } of marketing) {
    const anon = await visitor.req("GET", path);
    check(`signed-out visitor may GET listed ${kind} marketing photo`, anon.status === 200 && /image\//i.test(anon.type ?? ""), `${anon.status} ${anon.type}`);
    const asRider = await rider.req("GET", path);
    check(`rider may GET listed ${kind} marketing photo`, asRider.status === 200, `${asRider.status}`);
    const asDriver = await driver.req("GET", path);
    check(`driver may GET listed ${kind} marketing photo`, asDriver.status === 200, `${asDriver.status}`);
  }
  for (const [name, doc] of [["registration", regDoc], ["insurance", insDoc], ["inspection", inspDoc], ["ownership", ownDoc]]) {
    check(`signed-out visitor cannot open ${name} paper`, (await visitor.req("GET", doc.path)).status === 401, name);
    check(`rider cannot open ${name} paper`, (await rider.req("GET", doc.path)).status === 403, name);
    check(`driver cannot open ${name} paper`, (await driver.req("GET", doc.path)).status === 403, name);
  }
  const adminCars = await admin.req("GET", "/api/admin/rental/cars");
  const adminRow = (adminCars.json ?? []).find((c) => c.id === carId);
  check("admin may read every paper url on the fleet car", adminCars.status === 200 && adminRow?.registrationDocUrl === regDoc.path && adminRow?.insuranceDocUrl === insDoc.path, JSON.stringify(adminRow?.registrationDocUrl));
  check("admin may open registration paper bytes", (await admin.req("GET", regDoc.path)).status === 200);
  const licence = await upload(rider, "png");
  check("licence image is private to others", licence && (await driver.req("GET", licence.path)).status === 403 && (await rider.req("GET", licence.path)).status === 200);
  check("signed-out cannot open rider licence image", (await visitor.req("GET", licence.path)).status === 401);

  section("Hidden means unreachable");
  const hide = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "hidden" });
  check("TEST car is hidden again", hide.status === 200 && hide.json?.status === "hidden", JSON.stringify(hide.json?.status));
  for (const { path, kind } of marketing) {
    check(`hidden car ${kind} photo is refused signed out`, (await visitor.req("GET", path)).status === 401, kind);
    check(`hidden car ${kind} photo is refused to rider`, (await rider.req("GET", path)).status === 403, kind);
  }
  const gone = await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(galleryFrom)}&to=${encodeURIComponent(galleryTo)}`);
  check("hidden TEST car is not offered", !(gone.json ?? []).some((c) => c.id === carId));

  section("Neighbours unchanged — quote, tabs, admin rental list");
  const relistGallery = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "listed" });
  check("TEST car relists through admin PATCH for quote neighbour section", relistGallery.status === 200 && relistGallery.json?.status === "listed", JSON.stringify(relistGallery.json?.status));
  const q = await rider.req("POST", "/api/rent/quote", { carId, startsAt: galleryFrom, endsAt: galleryTo });
  check("quote still prices 2 days at $110.00 and deposit $250.00", q.status === 200 && q.json?.quote?.days === 2 && q.json?.quote?.rentalTotal === 110 && q.json?.quote?.deposit === 250, JSON.stringify(q.json?.quote));
  check("admin rental cars list still serves the TEST car", (adminCars.json ?? []).some((c) => c.id === carId) || (await admin.req("GET", "/api/admin/rental/cars")).json?.some((c) => c.id === carId));

  section("Broken URL and duplicate URLs");
  const ghostUpload = await upload(admin, "jpeg");
  check("ghost marketing JPEG upload POST and PUT succeed", ghostUpload?.postStatus === 200 && ghostUpload?.putStatus === 200 && ghostUpload?.path, ghostUpload?.path ?? "null");
  const ghostId = objectIdFromPath(ghostUpload.path);
  const dupRequest = [marketing[0].path, marketing[0].path, marketing[1].path];
  const fourPlusGhost = [marketing[0].path, marketing[1].path, marketing[2].path, ghostUpload.path];
  const bareBroken = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "Broken", year: new Date().getUTCFullYear() - 2, color: "Gray",
    licensePlate: "WO11374B", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
  });
  const brokenId = bareBroken.json?.id;
  check("broken-path fleet car is created hidden (POST never lists)", bareBroken.status === 200 && bareBroken.json?.status === "hidden" && brokenId, JSON.stringify(bareBroken.json?.status));
  const listedBroken = await admin.req("PATCH", `/api/admin/rental/cars/${brokenId}`, {
    vin: "WH11374BRKEN00011", photos: fourPlusGhost, status: "listed",
    inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
    registrationDocUrl: regDoc.path, insuranceDocUrl: insDoc.path, inspectionDocUrl: inspDoc.path, ownershipDocUrl: ownDoc.path,
    pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
  });
  check("broken-path car lists through the update door", listedBroken.status === 200 && listedBroken.json?.status === "listed", JSON.stringify(listedBroken.json?.problems ?? listedBroken.json?.status));
  await db.query("DELETE FROM stored_objects WHERE id = $1", [ghostId]);
  check("ghost marketing object removed from store (404 reachable)", (await visitor.head(ghostUpload.path)).status === 404, ghostUpload.path);

  const bareDup = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "DupUrls", year: new Date().getUTCFullYear() - 2, color: "Gray",
    licensePlate: "WO11374D", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
  });
  const dupId = bareDup.json?.id;
  check("duplicate-url fleet car is created hidden", bareDup.status === 200 && bareDup.json?.status === "hidden" && dupId, JSON.stringify(bareDup.json?.status));
  const listedDup = await admin.req("PATCH", `/api/admin/rental/cars/${dupId}`, {
    vin: "WH11374DUPURL0011", photos: dupRequest.concat(marketing[2].path, marketing[3].path), status: "listed",
    inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
    registrationDocUrl: regDoc.path, insuranceDocUrl: insDoc.path, inspectionDocUrl: inspDoc.path, ownershipDocUrl: ownDoc.path,
    pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
  });
  check("duplicate-url car lists through the update door", listedDup.status === 200 && listedDup.json?.status === "listed", JSON.stringify(listedDup.json?.problems ?? listedDup.json?.status));
  const dupStored = (await admin.req("GET", "/api/admin/rental/cars")).json?.find((c) => c.id === dupId);
  check("server dedupes duplicate photo paths on the car record", dupStored?.photos?.length === 4, JSON.stringify(dupStored?.photos));
  check("UI gallery layer still walks 3 duplicate-url slides", rentalGalleryEntries(dupRequest).length === 3, String(rentalGalleryEntries(dupRequest).length));

  check("no-photo gallery surface is empty", rentalGalleryIsEmpty([]));
  check("single-photo gallery has no carousel navigation", !rentalGalleryHasNavigation(1));

  section("Handover car — separate dates from gallery UI");
  const handMarketingPhotos = [await upload(admin, "jpeg"), await upload(admin, "jpeg"), await upload(admin, "jpeg"), await upload(admin, "jpeg")];
  const collectPhotos = [await upload(admin, "jpeg"), await upload(admin, "jpeg"), await upload(admin, "jpeg"), await upload(admin, "jpeg")];
  check("four marketing and four collection handover specimens upload (distinct)", handMarketingPhotos.every(Boolean) && collectPhotos.every(Boolean)
    && handMarketingPhotos.every((m, i) => m.path !== collectPhotos[i].path));
  const bareHandover = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "Handover", year: new Date().getUTCFullYear() - 2, color: "Blue",
    licensePlate: "WO11374H", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
  });
  const handoverCarId = bareHandover.json?.id;
  check("handover fleet car POST is hidden", bareHandover.status === 200 && bareHandover.json?.status === "hidden" && handoverCarId, JSON.stringify(bareHandover.json?.status));
  const listedHandover = await admin.req("PATCH", `/api/admin/rental/cars/${handoverCarId}`, {
    vin: "WH11374HANDVER001", photos: handMarketingPhotos.map((p) => p.path), status: "listed",
    inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
    registrationDocUrl: regDoc.path, insuranceDocUrl: insDoc.path, inspectionDocUrl: inspDoc.path, ownershipDocUrl: ownDoc.path,
    pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
  });
  check("separate handover fleet car lists through update door", listedHandover.status === 200 && listedHandover.json?.status === "listed", JSON.stringify(listedHandover.json?.problems ?? listedHandover.json?.status));
  check("gallery car still free on gallery dates", (await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(galleryFrom)}&to=${encodeURIComponent(galleryTo)}`)).json?.some((c) => c.id === carId));
  check("handover car free on handover dates", (await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(handoverFrom)}&to=${encodeURIComponent(handoverTo)}`)).json?.some((c) => c.id === handoverCarId));

  const reqBooking = await rider.req("POST", "/api/rent/bookings", {
    carId: handoverCarId, startsAt: handoverFrom, endsAt: handoverTo, licenceNumber: "WO11374-FICT-LIC", licenceImageUrl: licence.path,
  });
  const bookingId = reqBooking.json?.id;
  check("rider requests the handover rental", reqBooking.status === 200 && bookingId, JSON.stringify(reqBooking.json?.message ?? reqBooking.json));
  // Clear the driving record AFTER the request: the booking sets the renter's
  // licence (WO11374-FICT-LIC), and a changed licence resets any prior
  // clearance (server/rental/renters.ts), so the clearance must be recorded for
  // the licence the booking carries — the real flow, where PG Ride checks the
  // record once the licence is known, then the admin confirms.
  const drivingRecord = await admin.req("POST", `/api/admin/rental/renters/${FIXTURES.rider.id}/record`, { result: "cleared" });
  check("admin driving-record POST clears rider for handover rental", drivingRecord.status === 200, `${drivingRecord.status} ${JSON.stringify(drivingRecord.json?.message ?? drivingRecord.json?.recordStatus)}`);
  const confirmed = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/confirm`, {});
  check("admin confirms the handover booking", confirmed.status === 200 && confirmed.json?.status === "confirmed", `${confirmed.status} ${JSON.stringify(confirmed.json?.status ?? confirmed.json?.message)}`);
  const collectPaths = collectPhotos.map((p) => p.path);
  check("collection handover photo is not the same object as marketing on the listed car", !handMarketingPhotos.some((m) => m.path === collectPaths[0]));
  check("signed-out visitor may GET listed marketing on handover car", (await visitor.req("GET", handMarketingPhotos[0].path)).status === 200);
  check("signed-out visitor cannot open collection handover photo (not on car record)", (await visitor.req("GET", collectPaths[0])).status === 401);
  await db.query(
    `UPDATE rental_bookings SET status='collected', collected_at=NOW(), collect_odometer=12000, collect_photos=$2::jsonb,
      charge_intent_id='pi_e2e_wo11374', deposit_intent_id='pi_e2e_wo11374_dep', payment_status='charged', payment_error=NULL WHERE id=$1`,
    [bookingId, JSON.stringify(collectPaths)],
  );
  const collectPath = collectPaths[0];
  check("signed-out visitor cannot open collection handover photo", (await visitor.req("GET", collectPath)).status === 401);
  check("other driver cannot open collection handover photo", (await driver.req("GET", collectPath)).status === 403);
  check("renter on the booking may open collection handover photo", (await rider.req("GET", collectPath)).status === 200);
  const returnPhotos = [await upload(admin, "jpeg"), await upload(admin, "jpeg"), await upload(admin, "jpeg"), await upload(admin, "jpeg")];
  check("four return handover specimens upload with POST and PUT OK", returnPhotos.every((p) => p?.postStatus === 200 && p?.putStatus === 200 && p?.path), returnPhotos.map((p) => p?.path).join(","));
  const returnPaths = returnPhotos.map((p) => p.path);
  const marketingPathsOnHandover = handMarketingPhotos.map((m) => m.path);
  check("return handover photo paths are not the same objects as collection handover", returnPaths.every((p) => !collectPaths.includes(p)), returnPaths.join(","));
  check("return handover photo paths are not the same objects as marketing on handover car", returnPaths.every((p) => !marketingPathsOnHandover.includes(p)), returnPaths.join(","));
  await db.query(
    `UPDATE rental_bookings SET status='collected', collected_at=NOW() - interval '2 days', starts_at=$2::timestamptz, ends_at=$3::timestamptz WHERE id=$1`,
    [bookingId, handoverFrom, handoverTo],
  );
  const returned = await admin.req("POST", `/api/admin/rental/bookings/${bookingId}/return`, {
    odometer: 12150, photos: returnPaths, damageAmount: 0,
  });
  check("admin records return with handover photos", returned.status === 200 && (returned.json?.status === "returned" || returned.json?.status === "closed"), `${returned.status} ${returned.json?.status}`);
  const returnPath = returnPaths[0];
  check("signed-out visitor cannot open return handover photo", (await visitor.req("GET", returnPath)).status === 401);
  check("other driver cannot open return handover photo", (await driver.req("GET", returnPath)).status === 403);
  check("renter on the booking may open return handover photo", (await rider.req("GET", returnPath)).status === 200);
  check("gallery car still on find after handover on other car", (await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(galleryFrom)}&to=${encodeURIComponent(galleryTo)}`)).json?.some((c) => c.id === carId));

  section("Private owner — My cars door and no-photo surface");
  const ownerEmail = `e2e-wo11374-owner-${Date.now()}@example.com`;
  const owner = new Session(base); await owner.csrf();
  const ownerSignup = await owner.req("POST", "/api/auth/signup", {
    email: ownerEmail, password: "Str0ng!Pass123", firstName: "Pat", lastName: "Owner", phone: "2405550199",
    termsAccepted: true, privacyAccepted: true,
  });
  check("owner signup succeeds pending approval", ownerSignup.status === 200 && ownerSignup.json?.pendingApproval === true && ownerSignup.json?.user?.email?.toLowerCase() === ownerEmail.toLowerCase(), JSON.stringify(ownerSignup.json?.message ?? ownerSignup.status));
  const { rows: [ownerUser] } = await db.query("SELECT id FROM users WHERE email=$1", [ownerEmail.toLowerCase()]);
  const ownerApprove = await admin.req("POST", `/api/admin/users/${ownerUser.id}/approve`, {});
  check("admin approves the owner account", ownerApprove.status === 200, `${ownerApprove.status} ${JSON.stringify(ownerApprove.json?.message)}`);
  const ownerLogin = await owner.login(ownerEmail, "Str0ng!Pass123");
  check("owner signs in after approval", ownerLogin.status === 200, `${ownerLogin.status} ${JSON.stringify(ownerLogin.json?.message)}`);
  const ownerPhotos = [await upload(owner, "png"), await upload(owner, "png"), await upload(owner, "png"), await upload(owner, "png")];
  check("owner marketing photo uploads POST and PUT succeed", ownerPhotos.every((p) => p?.postStatus === 200 && p?.putStatus === 200), ownerPhotos.map((p) => p?.path).join(","));
  const ownerRegDoc = await upload(owner, "pdf");
  const ownerInsDoc = await upload(owner, "pdf");
  const ownerInspDoc = await upload(owner, "pdf");
  const ownerOwnDoc = await upload(owner, "pdf");
  check("owner paper uploads POST and PUT succeed", [ownerRegDoc, ownerInsDoc, ownerInspDoc, ownerOwnDoc].every((d) => d?.postStatus === 200 && d?.putStatus === 200 && d?.path), [ownerRegDoc, ownerInsDoc, ownerInspDoc, ownerOwnDoc].map((d) => d?.path).join(","));
  const ownerPayout = await owner.req("PUT", "/api/rent/owner-payout", { payoutMethod: "zelle", payoutDetails: ownerEmail });
  check("owner payout method is saved", ownerPayout.status === 200, `${ownerPayout.status} ${JSON.stringify(ownerPayout.json?.message)}`);
  const ownerCar = await owner.req("POST", "/api/rent/my-cars", {
    make: "TEST", model: "NoPhoto", year: new Date().getUTCFullYear() - 3, color: "Green", seats: 5, licensePlate: "WO11374O",
    vin: "WH11374WNER000011", dailyPrice: 55, deposit: 250, milesPerDay: 150, photos: ownerPhotos.map((p) => p.path),
    registrationDocUrl: ownerRegDoc.path, insuranceDocUrl: ownerInsDoc.path, inspectionDocUrl: ownerInspDoc.path, ownershipDocUrl: ownerOwnDoc.path,
    inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
    pickupLocation: { lat: 38.9073, lng: -76.7781, address: "12 Elm St, Bowie, MD" },
  });
  const ownerCarId = ownerCar.json?.id;
  check("owner creates private car with path strings on document fields", ownerCar.status === 200 && ownerCar.json?.ownerKind === "private" && ownerCar.json?.reviewStatus === "pending" && ownerCar.json?.status === "hidden" && ownerCarId
    && ownerCar.json?.registrationDocUrl === ownerRegDoc.path, JSON.stringify(ownerCar.json?.message ?? ownerCar.json?.registrationDocUrl));
  const ownerReview = await admin.req("POST", `/api/admin/rental/cars/${ownerCarId}/review`, { decision: "approve" });
  check("PG Ride approves owner car papers", ownerReview.status === 200 && ownerReview.json?.reviewStatus === "approved", `${ownerReview.status} ${JSON.stringify(ownerReview.json?.reviewStatus)}`);
  await db.query("UPDATE rental_cars SET photos='[]'::jsonb WHERE id=$1", [ownerCarId]);
  check("owner car row has zero marketing photos in API", ((await owner.req("GET", "/api/rent/my-cars")).json?.cars?.find((c) => c.id === ownerCarId)?.photos ?? ["x"]).length === 0);

  section("Gallery UI — mobile and desktop widths");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ hasTouch: true });
    await context.addCookies(cookiesToPlaywright(rider));
    const page = await context.newPage();
    const widths = [390, 1280];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto(`${base}/rent`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-testid="button-rent-tab-find"]').waitFor({ state: "visible", timeout: 15000 });
      check(`viewport ${w}px: Find a car / My rentals / My cars tabs present`, await page.locator('[data-testid="button-rent-tab-find"]').isVisible()
        && await page.locator('[data-testid="button-rent-tab-mine"]').isVisible()
        && await page.locator('[data-testid="button-rent-tab-cars"]').isVisible());
      await page.locator('[data-testid="input-rent-from"]').fill(localFrom);
      await page.locator('[data-testid="input-rent-to"]').fill(localTo);
      await page.waitForTimeout(500);
      await page.locator(`[data-testid="button-rent-car-${carId}"]`).click();
      await page.locator('[data-testid="input-rent-licence"]').fill("WO11374-FICT-LIC");
      await page.locator('[data-testid="input-rent-dob"]').fill("1990-06-15");
      const btn = page.locator(`[data-testid="button-rent-car-photos-${carId}"]`);
      await btn.waitFor({ state: "visible", timeout: 15000 });
      // WO #11393: on a desktop the card is as wide as the window, and a
      // 160px banner that fills cut every car into a thin slice. The phone
      // keeps its banner; the desktop frame is tall and fits the whole photo.
      const cover = await btn.locator("img").first().evaluate((img) => {
        const r = img.getBoundingClientRect();
        return { fit: getComputedStyle(img).objectFit, w: Math.round(r.width), h: Math.round(r.height) };
      });
      if (w < 768) {
        check(`viewport ${w}px: the listing photo is the phone banner it always was (160px, filled)`, cover.h === 160 && cover.fit === "cover", JSON.stringify(cover));
      } else {
        check(`viewport ${w}px: the listing photo is shown whole, never cropped`, cover.fit === "contain", JSON.stringify(cover));
        check(`viewport ${w}px: the listing photo's frame is no thin slice (at least 300px tall, no wider than 4 to 1)`, cover.h >= 300 && cover.w / cover.h <= 4, JSON.stringify(cover));
      }
      await btn.click();
      const dialog = dialogOf(page, carId);
      check(`viewport ${w}px: photo dialog opens`, await dialog.isVisible());
      await assertCurrentSlide(page, carId, 1, 5, { mustDecode: true, label: `viewport ${w}px slide 1 (JPEG)` });
      // WO #11382: the arrow keys work the moment the gallery opens, with no
      // focus help from the test (Keith found by use that they did nothing).
      const arrow = async (key, want, label) => {
        await page.keyboard.press(key);
        await page.waitForTimeout(250);
        const got = await counterText(page, carId);
        check(`viewport ${w}px: ${label}`, got.includes(want), got);
      };
      await arrow("ArrowRight", "Photo 2 of 5", "ArrowRight straight after opening moves to photo 2");
      await arrow("ArrowLeft", "Photo 1 of 5", "ArrowLeft straight after opening moves back to photo 1");
      for (let step = 1; step < 4; step++) {
        await page.locator(`[data-testid="button-rent-gallery-next-${carId}"]`).click();
        await page.waitForTimeout(200);
        await assertCurrentSlide(page, carId, step + 1, 5, { mustDecode: true, label: `viewport ${w}px after next → ${step + 1}` });
      }
      await page.locator(`[data-testid="button-rent-gallery-next-${carId}"]`).click();
      await page.waitForTimeout(400);
      check(`viewport ${w}px: slide 5 counter reached for HEIC signature-only`, (await visibleSlide(page, carId))?.index === 5);
      const heicImg = slideImg(page, carId, 5, 5);
      const nw = await heicImg.evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)).catch(() => 0);
      if (nw > 0) {
        await assertCurrentSlide(page, carId, 5, 5, { mustDecode: true, label: `viewport ${w}px HEIC decodes in this engine` });
      } else {
        await assertCurrentSlide(page, carId, 5, 5, { mustFallback: true, label: `viewport ${w}px HEIC honest fallback` });
      }
      await page.locator(`[data-testid="button-rent-gallery-prev-${carId}"]`).click();
      await page.waitForTimeout(200);
      check(`viewport ${w}px: previous button steps back`, (await counterText(page, carId)).includes("Photo 4 of 5"));
      await page.locator(`[data-testid="button-rent-gallery-thumb-${carId}-0"]`).click();
      check(`viewport ${w}px: thumbnail returns to photo 1`, (await counterText(page, carId)).includes("Photo 1 of 5"));
      // Focus is on a thumbnail here, outside the carousel region.
      await arrow("ArrowRight", "Photo 2 of 5", "ArrowRight with a thumbnail focused moves forward");
      await arrow("ArrowLeft", "Photo 1 of 5", "ArrowLeft with a thumbnail focused moves back");
      // After clicking the photo itself.
      await slideImg(page, carId, 1, 5).click();
      await arrow("ArrowRight", "Photo 2 of 5", "ArrowRight after clicking the photo moves forward");
      await arrow("ArrowLeft", "Photo 1 of 5", "ArrowLeft after clicking the photo moves back");
      // With a control inside the carousel focused, one press is one photo, never two.
      await page.locator(`[data-testid="button-rent-gallery-next-${carId}"]`).focus();
      await arrow("ArrowRight", "Photo 2 of 5", "ArrowRight with the Next button focused moves exactly one photo");
      await arrow("ArrowLeft", "Photo 1 of 5", "ArrowLeft with the Next button focused moves exactly one photo back");
      const box = await dialog.boundingBox();
      if (box) {
        const y = box.y + box.height / 2;
        const startX = box.x + box.width - 40;
        const endX = box.x + 40;
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: startX, y }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: endX, y }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.waitForTimeout(400);
        check(`viewport ${w}px: touch swipe advances slide`, (await counterText(page, carId)).includes("Photo 2 of 5"), await counterText(page, carId));
      }
      await page.locator(`[data-testid="button-rent-gallery-close-${carId}"]`).click();
      check(`viewport ${w}px: close returns to find cars with exact collect datetime`, await page.locator('[data-testid="input-rent-from"]').inputValue() === localFrom);
      check(`viewport ${w}px: close returns exact return datetime`, await page.locator('[data-testid="input-rent-to"]').inputValue() === localTo);
      check(`viewport ${w}px: close keeps request form licence typed`, await page.locator('[data-testid="input-rent-licence"]').inputValue() === "WO11374-FICT-LIC");
      check(`viewport ${w}px: close keeps request form dob typed`, await page.locator('[data-testid="input-rent-dob"]').inputValue() === "1990-06-15");
      const quoteText = (await page.locator('[data-testid="text-rent-quote"]').textContent()) ?? "";
      check(`viewport ${w}px: Rent this car form shows rental total ${money(110)}`, quoteText.includes(money(110)), quoteText);
      check(`viewport ${w}px: Rent this car form shows deposit ${money(250)}`, quoteText.includes(money(250)), quoteText);
    }

    await page.goto(`${base}/rent`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="input-rent-from"]').fill(localFrom);
    await page.locator('[data-testid="input-rent-to"]').fill(localTo);
    await page.waitForTimeout(500);
    const brokenListed = (await admin.req("GET", "/api/admin/rental/cars")).json?.find((c) => c.id === brokenId);
    check("broken-path car is still listed in admin", brokenListed?.status === "listed", JSON.stringify(brokenListed?.status));
    await page.locator(`[data-testid="button-rent-car-photos-${brokenId}"]`).click();
    await dialogOf(page, brokenId).waitFor({ state: "visible", timeout: 15000 });
    // The ghost (deleted → 404) photo is the 4th of this car's four; slides 1-3
    // are real. The fallback must be scoped to the broken slide only, so the
    // first (real) slide shows none and slide 4 shows the not-found fallback.
    const goodSlideFb = slideFallback(page, brokenId, 1, 4);
    await page.waitForTimeout(800);
    check("broken car first (real) slide shows no fallback", !(await goodSlideFb.isVisible()));
    await page.locator(`[data-testid="button-rent-gallery-thumb-${brokenId}-3"]`).click();
    const brokenFb = slideFallback(page, brokenId, 4, 4);
    await brokenFb.waitFor({ state: "visible", timeout: 15000 });
    check("broken photo shows slide-index-scoped fallback", await brokenFb.isVisible());
    const brokenWords = ((await brokenFb.textContent()) ?? "").trim();
    check("broken photo names not-found wording", brokenWords === "This photo could not be found.", brokenWords);
    await page.locator(`[data-testid="button-rent-gallery-close-${brokenId}"]`).click();

    await page.locator(`[data-testid="button-rent-car-photos-${dupId}"]`).click();
    check("duplicate-url public car opens at 1 of 4 stored photos", (await counterText(page, dupId)).includes("Photo 1 of 4"));
    await page.locator(`[data-testid="button-rent-gallery-next-${dupId}"]`).click();
    check("duplicate-url public car second slide reachable", (await counterText(page, dupId)).includes("Photo 2 of 4"));
    await page.locator(`[data-testid="button-rent-gallery-close-${dupId}"]`).click();

    await page.locator('[data-testid="button-rent-tab-mine"]').click();
    const myRentals = page.locator('[data-testid="text-no-rentals"], [data-testid^="card-my-rental-"]').first();
    await myRentals.waitFor({ state: "visible", timeout: 15000 });
    check("My rentals tab opens", await myRentals.isVisible());
  } finally {
    await browser.close();
  }

  const ownerBrowser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined, args: ["--no-sandbox"] });
  try {
    const ownerCtx = await ownerBrowser.newContext();
    await ownerCtx.addCookies(cookiesToPlaywright(owner));
    const ownerPage = await ownerCtx.newPage();
    await ownerPage.goto(`${base}/rent`, { waitUntil: "domcontentloaded" });
    await ownerPage.locator('[data-testid="button-rent-tab-cars"]').click();
    const ownerCard = ownerPage.locator(`[data-testid="card-owner-car-${ownerCarId}"]`);
    await ownerCard.waitFor({ state: "visible", timeout: 15000 });
    check("owner My cars shows their car card", await ownerCard.isVisible());
    check("no-photo surface is visible on owner car", await ownerPage.locator(`[data-testid="rent-car-no-photos-${ownerCarId}"]`).isVisible());
    check("listed TEST gallery car does not use no-photo on owner tab", (await ownerPage.locator(`[data-testid="rent-car-no-photos-${carId}"]`).count()) === 0);
  } finally {
    await ownerBrowser.close();
  }

  const finalHideGallery = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "hidden" });
  check("final cleanup PATCH hides TEST gallery car", finalHideGallery.status === 200 && finalHideGallery.json?.status === "hidden", JSON.stringify(finalHideGallery.json?.status));
  for (const [label, id] of [["broken-path", brokenId], ["duplicate-url", dupId], ["handover", handoverCarId], ["owner no-photo", ownerCarId]]) {
    if (!id) continue;
    const hid = await admin.req("PATCH", `/api/admin/rental/cars/${id}`, { status: "hidden" });
    check(`final cleanup PATCH hides ${label} fleet car`, hid.status === 200 && hid.json?.status === "hidden", JSON.stringify(hid.json?.status));
  }
}