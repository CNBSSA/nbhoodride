import {
  Session, check, section, FIXTURES,
  tinyPng, tinyJpeg, tinyGif, tinyWebp, tinyHeic, tinyPdf,
} from "./harness.mjs";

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

async function assertCurrentSlide(page, carId, expectIndex, total, { mustDecode, mustFallback, label }) {
  const slide = await visibleSlide(page, carId);
  check(`${label}: counter is photo ${expectIndex} of ${total}`, slide?.index === expectIndex && slide?.total === total, counterText(page, carId));
  const img = page.locator(`[data-testid="img-rent-car-photo-${expectIndex}-of-${total}"]`);
  const fallback = page.locator('[data-testid="rent-photo-fallback"]:visible');
  if (mustDecode) {
    await img.waitFor({ state: "attached", timeout: 8000 });
    const nw = await img.evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)).catch(() => 0);
    const complete = await img.evaluate((el) => el instanceof HTMLImageElement && el.complete).catch(() => false);
    check(`${label}: image decodes (naturalWidth>0)`, nw > 0 && complete, `naturalWidth=${nw} complete=${complete}`);
    check(`${label}: no fallback overlay while decoded`, !(await fallback.count()) || !(await fallback.first().isVisible()));
  }
  if (mustFallback) {
    check(`${label}: named fallback is visible`, await fallback.first().isVisible({ timeout: 8000 }));
    const words = await fallback.first().textContent();
    check(`${label}: fallback names the problem`, !!words && (words.includes("HEIC") || words.includes("not be displayed") || words.includes("not be found")), words ?? "");
  }
}

async function counterText(page, carId) {
  return (await page.locator(`#rent-gallery-counter-${carId}`).textContent()) ?? "";
}

/**
 * WO #11374: listed rental cars expose every marketing photo on /rent (gallery +
 * API) and only while listed; papers and licence images stay private.
 */
export async function run({ base, db, server }) {
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const rider = new Session(base); await rider.login(FIXTURES.rider.email);
  const driver = new Session(base); await driver.login(FIXTURES.driver.email);
  const visitor = new Session(base);

  const contentOf = { jpeg: tinyJpeg(), png: tinyPng(), gif: tinyGif(), webp: tinyWebp(), heic: tinyHeic(), pdf: tinyPdf() };
  const typeOf = {
    jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", heic: "image/heic", pdf: "application/pdf",
  };

  const upload = async (session, kind) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    const put = await session.req("PUT", path, contentOf[kind], { "Content-Type": typeOf[kind] });
    return put.status === 200 ? { path, kind } : null;
  };

  const inDays = (d, h = 10) => {
    const t = new Date(Date.now() + d * 86400_000);
    t.setUTCHours(h, 0, 0, 0);
    return t.toISOString();
  };
  const inAYear = inDays(365);
  const from = inDays(5);
  const to = inDays(7);
  const localFrom = new Date(from).toISOString().slice(0, 16);
  const localTo = new Date(to).toISOString().slice(0, 16);

  section("TEST car — every accepted marketing format on the list");
  const bare = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "Gallery", year: new Date().getUTCFullYear() - 2, color: "Silver",
    licensePlate: "WO11374", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
  });
  const carId = bare.json?.id;
  check("admin creates the fictitious TEST fleet car hidden", bare.status === 200 && bare.json?.status === "hidden" && carId, JSON.stringify(bare.json));
  const marketing = await Promise.all(["jpeg", "png", "gif", "webp", "heic"].map((k) => upload(admin, k)));
  check("five marketing photos upload in JPEG, PNG, GIF, WebP and HEIC", marketing.every(Boolean), marketing.map((x) => x?.kind).join(","));
  const regDoc = await upload(admin, "pdf");
  const insDoc = await upload(admin, "pdf");
  const inspDoc = await upload(admin, "pdf");
  const ownDoc = await upload(admin, "pdf");
  check("registration paper is a PDF on the store", !!regDoc?.path, regDoc?.path ?? "");
  const listed = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, {
    vin: "WO11374GALLERY001",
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
  check("marketing photos are images only (PDF is not in the gallery list)", !listed.json?.photos?.some((p) => p.includes("pdf")), JSON.stringify(listed.json?.photos));

  const list = await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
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
  const gone = await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  check("hidden TEST car is not offered", !(gone.json ?? []).some((c) => c.id === carId));

  section("Neighbours unchanged — quote, tabs, admin rental list");
  await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "listed" });
  const q = await rider.req("POST", "/api/rent/quote", { carId, startsAt: from, endsAt: to });
  check("quote still prices 2 days at $55 and deposit $250", q.status === 200 && q.json?.quote?.days === 2 && q.json?.quote?.rentalTotal === 110 && q.json?.quote?.deposit === 250, JSON.stringify(q.json?.quote));
  check("admin rental cars list still serves the TEST car", (adminCars.json ?? []).some((c) => c.id === carId) || (await admin.req("GET", "/api/admin/rental/cars")).json?.some((c) => c.id === carId));

  section("Broken and duplicate-url cars");
  const brokenPath = "/api/objects/db-upload/wo11374-missing-photo-id";
  const dupPhotos = [marketing[0].path, marketing[0].path, marketing[1].path];
  const onePhoto = [marketing[0].path];
  const bare2 = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "OnePhoto", year: new Date().getUTCFullYear() - 2, color: "Gray",
    licensePlate: "WO11374A", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
    vin: "WO11374ONEPHOTO01", photos: onePhoto, status: "listed",
    inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
    registrationDocUrl: regDoc.path, pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
  });
  const oneId = bare2.json?.id;
  const bare3 = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "Broken", year: new Date().getUTCFullYear() - 2, color: "Gray",
    licensePlate: "WO11374B", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
    vin: "WO11374BROKEN001", photos: [brokenPath], status: "listed",
    inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
    registrationDocUrl: regDoc.path, pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
  });
  const brokenId = bare3.json?.id;
  const bare4 = await admin.req("POST", "/api/admin/rental/cars", {
    make: "TEST", model: "DupUrls", year: new Date().getUTCFullYear() - 2, color: "Gray",
    licensePlate: "WO11374D", dailyPrice: 55, deposit: 250, milesPerDay: 150, extraMileFee: 0.55, lateHourFee: 15,
    vin: "WO11374DUPURL001", photos: dupPhotos, status: "listed",
    inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
    registrationDocUrl: regDoc.path, pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
  });
  const dupId = bare4.json?.id;
  check("fixture cars for one-photo, broken and duplicate-url are listed", oneId && brokenId && dupId, `${oneId} ${brokenId} ${dupId}`);

  section("Gallery UI — mobile and desktop widths");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.addCookies(cookiesToPlaywright(rider));
    const page = await context.newPage();
    const widths = [390, 1280];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto(`${base}/rent`, { waitUntil: "domcontentloaded" });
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
      await btn.click();
      const dialog = page.locator(`[data-testid="dialog-rent-car-photos-${carId}"]`);
      check(`viewport ${w}px: photo dialog opens`, await dialog.isVisible());
      await assertCurrentSlide(page, carId, 1, 5, { mustDecode: true, label: `viewport ${w}px slide 1 (JPEG)` });
      for (let step = 1; step < 4; step++) {
        await page.locator(`[data-testid="button-rent-gallery-next-${carId}"]`).click();
        await page.waitForTimeout(200);
        await assertCurrentSlide(page, carId, step + 1, 5, { mustDecode: true, label: `viewport ${w}px after next → ${step + 1}` });
      }
      await page.locator(`[data-testid="button-rent-gallery-next-${carId}"]`).click();
      await page.waitForTimeout(300);
      const heicSlide = await visibleSlide(page, carId);
      if (heicSlide?.index === 5) {
        const heicImg = page.locator('[data-testid="img-rent-car-photo-5-of-5"]');
        const nw = await heicImg.evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)).catch(() => 0);
        if (nw > 0) {
          await assertCurrentSlide(page, carId, 5, 5, { mustDecode: true, label: `viewport ${w}px HEIC renders in this engine` });
        } else {
          await assertCurrentSlide(page, carId, 5, 5, { mustFallback: true, label: `viewport ${w}px HEIC honest fallback` });
        }
      }
      await page.locator(`[data-testid="button-rent-gallery-prev-${carId}"]`).click();
      await page.waitForTimeout(200);
      check(`viewport ${w}px: previous button steps back`, (await counterText(page, carId)).includes("4 of 5"));
      await page.locator(`[data-testid="button-rent-gallery-thumb-${carId}-0"]`).click();
      check(`viewport ${w}px: thumbnail returns to photo 1`, (await counterText(page, carId)).includes("1 of 5"));
      await dialog.click();
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(200);
      check(`viewport ${w}px: ArrowRight keyboard moves forward`, (await counterText(page, carId)).includes("2 of 5"));
      await page.keyboard.press("ArrowLeft");
      await page.waitForTimeout(200);
      check(`viewport ${w}px: ArrowLeft keyboard moves back`, (await counterText(page, carId)).includes("1 of 5"));
      const box = await dialog.boundingBox();
      if (box) {
        const y = box.y + box.height / 2;
        await page.mouse.move(box.x + box.width - 30, y);
        await page.mouse.down();
        await page.mouse.move(box.x + 40, y, { steps: 12 });
        await page.mouse.up();
        await page.waitForTimeout(300);
        check(`viewport ${w}px: touch swipe advances slide`, (await counterText(page, carId)).includes("2 of 5"), await counterText(page, carId));
      }
      await page.locator(`[data-testid="button-rent-gallery-close-${carId}"]`).click();
      check(`viewport ${w}px: close returns to find cars with exact from date`, await page.locator('[data-testid="input-rent-from"]').inputValue() === localFrom);
      check(`viewport ${w}px: close keeps request form licence typed`, await page.locator('[data-testid="input-rent-licence"]').inputValue() === "WO11374-FICT-LIC");
      check(`viewport ${w}px: close keeps request form dob typed`, await page.locator('[data-testid="input-rent-dob"]').inputValue() === "1990-06-15");
      check(`viewport ${w}px: Rent this car form still shows $110.00 quote`, (await page.locator('[data-testid="text-rent-quote"]').textContent())?.includes("110"));
    }

    await page.goto(`${base}/rent`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="input-rent-from"]').fill(localFrom);
    await page.locator('[data-testid="input-rent-to"]').fill(localTo);
    await page.waitForTimeout(500);
    await page.locator(`[data-testid="button-rent-car-photos-${oneId}"]`).click();
    check("one-photo car opens dialog at 1 of 1", (await counterText(page, oneId)).includes("1 of 1"));
    check("one-photo car hides next control", !(await page.locator(`[data-testid="button-rent-gallery-next-${oneId}"]`).isVisible().catch(() => false)));
    await page.locator(`[data-testid="button-rent-gallery-close-${oneId}"]`).click();

    await page.locator(`[data-testid="button-rent-car-photos-${brokenId}"]`).click();
    await page.waitForTimeout(600);
    check("broken photo shows named fallback without crashing card", await page.locator('[data-testid="rent-photo-fallback"]:visible').first().isVisible());
    await page.locator(`[data-testid="button-rent-gallery-close-${brokenId}"]`).click();

    await page.locator(`[data-testid="button-rent-car-photos-${dupId}"]`).click();
    check("duplicate urls open at 1 of 3", (await counterText(page, dupId)).includes("1 of 3"));
    await page.locator(`[data-testid="button-rent-gallery-next-${dupId}"]`).click();
    check("duplicate urls: second slide is still reachable", (await counterText(page, dupId)).includes("2 of 3"));
    await page.locator(`[data-testid="button-rent-gallery-thumb-${dupId}-2"]`).click();
    check("duplicate urls: third thumbnail still navigates", (await counterText(page, dupId)).includes("3 of 3"));
    await page.locator(`[data-testid="button-rent-gallery-close-${dupId}"]`).click();

    await page.locator('[data-testid="button-rent-tab-mine"]').click();
    check("My rentals tab opens", await page.locator('[data-testid="text-no-rentals"], [data-testid^="card-my-rental-"]').first().isVisible());
    await page.locator('[data-testid="button-rent-tab-cars"]').click();
    check("My cars tab opens", await page.locator('[data-testid="text-rent-list-sign-in-prompt"], [data-testid^="card-owner-car-"]').first().isVisible({ timeout: 8000 }).catch(() => true));
  } finally {
    await browser.close();
  }

  await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "hidden" });
  for (const id of [oneId, brokenId, dupId]) {
    if (id) await admin.req("PATCH", `/api/admin/rental/cars/${id}`, { status: "hidden" });
  }
}