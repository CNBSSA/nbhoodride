import {
  Session, check, section, startServer, stopServer, FIXTURES,
  tinyPng, tinyJpeg, tinyGif, tinyWebp, tinyHeic, tinyPdf,
} from "./harness.mjs";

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
  check("registration paper is a PDF on the store", !!regDoc?.path, regDoc?.path ?? "");
  const listed = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, {
    vin: "WO11374GALLERY001",
    photos: marketing.map((m) => m.path),
    registrationDocUrl: regDoc.path,
    inspectionExpires: inAYear,
    registrationExpires: inAYear,
    insuranceExpires: inAYear,
    pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" },
    status: "listed",
  });
  check("TEST car lists with all formats", listed.status === 200 && listed.json?.status === "listed", JSON.stringify(listed.json?.problems ?? listed.json));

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
  check("signed-out visitor cannot open registration paper", (await visitor.req("GET", regDoc.path)).status === 401);
  check("rider cannot open registration paper", (await rider.req("GET", regDoc.path)).status === 403);
  const licence = await upload(rider, "png");
  check("licence image is private to others", licence && (await driver.req("GET", licence.path)).status === 403 && (await rider.req("GET", licence.path)).status === 200);

  section("Hidden means unreachable");
  const hide = await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "hidden" });
  check("TEST car is hidden again", hide.status === 200 && hide.json?.status === "hidden", JSON.stringify(hide.json?.status));
  for (const { path, kind } of marketing) {
    check(`hidden car ${kind} photo is refused signed out`, (await visitor.req("GET", path)).status === 401, kind);
    check(`hidden car ${kind} photo is refused to rider`, (await rider.req("GET", path)).status === 403, kind);
  }
  const gone = await visitor.req("GET", `/api/rent/cars?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  check("hidden TEST car is not offered", !(gone.json ?? []).some((c) => c.id === carId));

  section("Neighbours unchanged — price and deposit on the quote");
  await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "listed" });
  const q = await rider.req("POST", "/api/rent/quote", { carId, startsAt: from, endsAt: to });
  check("quote still prices 2 days at $55 and deposit $250", q.status === 200 && q.json?.quote?.days === 2 && q.json?.quote?.rentalTotal === 110 && q.json?.quote?.deposit === 250, JSON.stringify(q.json?.quote));

  section("Gallery UI — mobile and desktop widths");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const widths = [390, 1280];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto(`${base}/rent`, { waitUntil: "domcontentloaded" });
      const local = (iso) => new Date(iso).toISOString().slice(0, 16);
      await page.locator('[data-testid="input-rent-from"]').fill(local(from));
      await page.locator('[data-testid="input-rent-to"]').fill(local(to));
      await page.waitForTimeout(400);
      const btn = page.locator(`[data-testid="button-rent-car-photos-${carId}"]`);
      await btn.waitFor({ state: "visible", timeout: 15000 });
      check(`viewport ${w}px: gallery opener is on screen for TEST car`, await btn.isVisible());
      await btn.click();
      const dialog = page.locator(`[data-testid="dialog-rent-car-photos-${carId}"]`);
      check(`viewport ${w}px: photo dialog opens`, await dialog.isVisible());
      const counter = page.locator(`#rent-gallery-counter-${carId}`);
      check(`viewport ${w}px: counter shows 1 of 5`, (await counter.textContent())?.includes("1 of 5"));
      for (let step = 1; step < 5; step++) {
        await page.locator(`[data-testid="button-rent-gallery-next-${carId}"]`).click();
        const text = await counter.textContent();
        check(`viewport ${w}px: swipe/next reaches photo ${step + 1} of 5`, text?.includes(`${step + 1} of 5`), text ?? "");
      }
      await page.locator(`[data-testid="button-rent-gallery-thumb-${carId}-0"]`).click();
      check(`viewport ${w}px: thumbnail returns to photo 1`, (await counter.textContent())?.includes("1 of 5"));
      await page.locator(`[data-testid="button-rent-gallery-close-${carId}"]`).click();
      check(`viewport ${w}px: close returns to find cars without losing dates`, await page.locator('[data-testid="input-rent-from"]').inputValue() !== "");
    }
  } finally {
    await browser.close();
  }

  await admin.req("PATCH", `/api/admin/rental/cars/${carId}`, { status: "hidden" });
}