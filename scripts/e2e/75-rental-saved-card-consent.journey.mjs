import { createServer } from "node:http";
import { chromium } from "playwright";
import { Session, check, section, startServer, stopServer, FIXTURES, PASSWORD, tinyPng, rentBookWithConsent, rentalPaymentConsent, driverRentPaymentConsent } from "./harness.mjs";

/**
 * WO #11375 — rental saved Stripe card (Keith Gate 1 cure 2):
 *
 *   FAIL CLOSED / SHOWN = CHARGEABLE / CONSENTED = CHARGED
 *   - listing outage refuses request/collection (no empty last4/brand soft-fail)
 *   - chargeablePaymentMethodId never falls back to Stripe default/first
 *   - collection/settlement/driver charges use paymentConsent.paymentMethodId
 *
 *   UI (Chromium via existing Playwright harness):
 *   - masked card; gates; consent reset; card-setup return draft; My rentals recovery
 *
 *   Money (independent figures to the cent; Stripe stub specimens only):
 *   - exact failed settlement state then retry cents + money-once
 */

function round2(n) { return Math.round(n * 100) / 100; }

/** Independent settleReturn math (shared/rental.ts) — never trust the server's own settlement as expected. */
function expectSettlement({ milesAllowed, extraMileFee, lateHourFee, deposit, milesDriven, lateHours, damage }) {
  const extraMiles = Math.max(0, milesDriven - Math.max(0, milesAllowed));
  const extraMilesCharge = round2(extraMiles * Math.max(0, extraMileFee));
  const lateCharge = round2(Math.max(0, lateHours) * Math.max(0, lateHourFee));
  const extrasTotal = round2(extraMilesCharge + lateCharge + round2(damage));
  const fromDeposit = round2(Math.min(extrasTotal, deposit));
  return {
    milesDriven, extraMiles, extraMilesCharge, lateHours, lateCharge, damage: round2(damage), extrasTotal,
    fromDeposit, depositReleased: round2(deposit - fromDeposit), beyondDeposit: round2(extrasTotal - fromDeposit),
  };
}

async function stripeStub() {
  const intents = new Map();
  const byKey = new Map();
  const state = {
    mode: "succeed",
    declineAfterSucceedsForBooking: null,
    declinePurpose: null,
    expired: false,
    dualCards: false,
    outageList: false,
    /** When set, list returns only this PM id (for changed-card specimens). */
    onlyPmId: null,
    creates: [], refunds: [], cancels: [], captures: [],
  };
  let n = 0;
  const parse = (text) => {
    const out = {};
    for (const [k, v] of new URLSearchParams(text)) {
      const m = /^(\w+)\[(\w+)\]$/.exec(k);
      if (m) { out[m[1]] = out[m[1]] ?? {}; out[m[1]][m[2]] = v; } else out[k] = v;
    }
    return out;
  };
  const send = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json", "request-id": `req_${++n}` }); res.end(JSON.stringify(body)); };
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const url = new URL(req.url, "http://stub");
    const body = parse(raw);
    if (req.method === "POST" && url.pathname === "/v1/payment_intents") {
      const key = req.headers["idempotency-key"];
      const done = byKey.get(key);
      if (done) return send(res, done.code, done.body);
      const bookingIdMeta = body.metadata?.rentalBookingId;
      const purpose = body.metadata?.type || body.metadata?.purpose;
      if (state.declinePurpose && purpose === state.declinePurpose) {
        const pi = { id: `pi_stub_${++n}`, object: "payment_intent", amount: Number(body.amount), currency: "usd", customer: body.customer, metadata: body.metadata ?? {}, status: "requires_payment_method", created: n };
        intents.set(pi.id, pi);
        const err = { error: { type: "card_error", code: "card_declined", message: "Your card was declined.", payment_intent: pi } };
        byKey.set(key, { code: 402, body: err });
        state.creates.push({ key, pi, outcome: "declined" });
        return send(res, 402, err);
      }
      if (state.declineAfterSucceedsForBooking && bookingIdMeta === state.declineAfterSucceedsForBooking) {
        const already = state.creates.filter((c) => c.pi.metadata?.rentalBookingId === bookingIdMeta && c.outcome !== "declined").length;
        if (already >= 1) state.mode = "decline";
        else state.mode = "succeed";
      }
      if (state.mode === "decline") {
        const pi = { id: `pi_stub_${++n}`, object: "payment_intent", amount: Number(body.amount), currency: "usd", customer: body.customer, metadata: body.metadata ?? {}, status: "requires_payment_method", created: n };
        intents.set(pi.id, pi);
        const err = { error: { type: "card_error", code: "card_declined", message: "Your card was declined.", payment_intent: pi } };
        byKey.set(key, { code: 402, body: err });
        state.creates.push({ key, pi, outcome: "declined" });
        return send(res, 402, err);
      }
      const pi = {
        id: `pi_stub_${++n}`, object: "payment_intent", amount: Number(body.amount), currency: "usd",
        customer: body.customer, metadata: body.metadata ?? {}, created: n,
        status: body.capture_method === "manual" ? "requires_capture" : "succeeded",
      };
      intents.set(pi.id, pi); byKey.set(key, { code: 200, body: pi });
      state.creates.push({ key, pi, outcome: pi.status });
      return send(res, 200, pi);
    }
    if (req.method === "GET" && url.pathname === "/v1/payment_intents") {
      const customer = url.searchParams.get("customer");
      const data = [...intents.values()].filter((p) => p.customer === customer).sort((a, b) => b.created - a.created);
      return send(res, 200, { object: "list", data, has_more: false, url: "/v1/payment_intents" });
    }
    if (req.method === "GET" && url.pathname === "/v1/payment_methods") {
      const customer = url.searchParams.get("customer");
      if (state.outageList) {
        return send(res, 500, { error: { type: "api_error", message: "Stripe outage specimen" } });
      }
      if (state.expired) {
        return send(res, 200, {
          object: "list",
          data: [{
            id: "pm_e2e_expired", object: "payment_method", type: "card", customer,
            card: { brand: "visa", last4: "0000", exp_month: 1, exp_year: 2020 },
          }],
          has_more: false,
        });
      }
      if (state.onlyPmId) {
        const last4 = state.onlyPmId === "pm_e2e_rent75_b" ? "5555" : "4242";
        const brand = state.onlyPmId === "pm_e2e_rent75_b" ? "mastercard" : "visa";
        return send(res, 200, {
          object: "list",
          data: [{
            id: state.onlyPmId, object: "payment_method", type: "card", customer,
            card: { brand, last4, exp_month: 12, exp_year: 2030 },
          }],
          has_more: false,
        });
      }
      if (state.dualCards) {
        return send(res, 200, {
          object: "list",
          data: [
            { id: "pm_stripe_default", object: "payment_method", type: "card", customer, card: { brand: "mastercard", last4: "4444", exp_month: 6, exp_year: 2031 } },
            { id: "pm_e2e_rent75", object: "payment_method", type: "card", customer, card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } },
          ],
          has_more: false,
        });
      }
      return send(res, 200, {
        object: "list",
        data: [{
          id: "pm_e2e_rent75", object: "payment_method", type: "card", customer,
          card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 },
        }],
        has_more: false,
      });
    }
    if (req.method === "GET" && /^\/v1\/customers\//.test(url.pathname)) {
      const def = state.dualCards ? "pm_stripe_default" : "pm_e2e_rent75";
      return send(res, 200, { id: url.pathname.split("/").pop(), object: "customer", invoice_settings: { default_payment_method: def } });
    }
    const one = /^\/v1\/payment_intents\/([\w]+)(?:\/(capture|cancel))?$/.exec(url.pathname);
    if (one) {
      const pi = intents.get(one[1]);
      if (!pi) return send(res, 404, { error: { type: "invalid_request_error", message: "No such payment_intent" } });
      if (!one[2]) return send(res, 200, pi);
      if (pi.status !== "requires_capture") {
        return send(res, 400, { error: { type: "invalid_request_error", message: `unexpected status ${pi.status}` } });
      }
      if (one[2] === "capture") {
        pi.status = "succeeded";
        if (body.amount_to_capture) pi.amount_received = Number(body.amount_to_capture);
        state.captures.push({ id: pi.id, amount: pi.amount_received ?? pi.amount });
      } else {
        pi.status = "canceled";
        state.cancels.push({ id: pi.id, amount: pi.amount });
      }
      return send(res, 200, pi);
    }
    if (req.method === "POST" && url.pathname === "/v1/refunds") {
      // Full refunds omit amount — use the PaymentIntent's amount (Stripe behaviour).
      const pi = intents.get(body.payment_intent);
      const amount = body.amount !== undefined && body.amount !== ""
        ? Number(body.amount)
        : Number(pi?.amount ?? 0);
      state.refunds.push({ payment_intent: body.payment_intent, amount });
      return send(res, 200, { id: `re_stub_${++n}`, object: "refund", status: "succeeded", payment_intent: body.payment_intent, amount });
    }
    send(res, 404, { error: { type: "invalid_request_error", message: `stub has no ${req.method} ${url.pathname}` } });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    charged: (bookingId, type) => state.creates.filter((c) => c.pi.metadata?.rentalBookingId === bookingId && c.pi.metadata?.type === type && c.outcome !== "declined"),
    close: () => new Promise((r) => server.close(r)),
  };
}

export async function run({ base, db }) {
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const rider = new Session(base); await rider.login(FIXTURES.rider.email);
  const stub = await stripeStub();
  const srv = await startServer({
    STRIPE_API_BASE_FOR_TESTS: stub.url,
    RENTAL_ENABLED: "true",
    VITE_STRIPE_PUBLIC_KEY: "pk_test_e2e_fake",
    // Plain http://127.0.0.1 Chromium/WebKit need non-Secure session cookies
    // (same as layout-audit / every-button).
    E2E_INSECURE_COOKIES: "1",
  });
  const a = new Session(srv.base); await a.login(FIXTURES.admin.email);
  const r = new Session(srv.base); await r.login(FIXTURES.rider.email);
  const carIds = [];
  const assignmentIds = [];
  const upload = async (session) => {
    const up = await session.req("POST", "/api/objects/upload?store=db", {});
    const path = new URL(up.json?.uploadURL ?? "http://x/").pathname;
    return (await session.req("PUT", path, tinyPng(), { "Content-Type": "image/png" })).status === 200 ? path : null;
  };
  const inDays = (d, h = 10) => { const t = new Date(Date.now() + d * 86400_000); t.setUTCHours(h, 0, 0, 0); return t.toISOString(); };
  const inAYear = inDays(365);
  const photos = async (session) => [await upload(session), await upload(session), await upload(session), await upload(session)];
  await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);

  try {
    section("Config gates: secret absent vs setup unavailable");
    const cfgOk = await r.req("GET", "/api/payment/config");
    check("with secret + client key: enabled and cardOnFileEnabled", cfgOk.status === 200 && cfgOk.json?.enabled === true && cfgOk.json?.cardOnFileEnabled === true, JSON.stringify(cfgOk.json));

    const offPay = await startServer({ RENTAL_ENABLED: "true", STRIPE_SECRET_KEY: "", VITE_STRIPE_PUBLIC_KEY: "pk_test_e2e_fake" });
    try {
      const offRider = new Session(offPay.base); await offRider.login(FIXTURES.rider.email);
      const cfgOff = await offRider.req("GET", "/api/payment/config");
      check("secret absent → enabled false", cfgOff.json?.enabled === false, JSON.stringify(cfgOff.json));
      const refused = await offRider.req("POST", "/api/rent/bookings", {
        carId: "x", startsAt: inDays(2), endsAt: inDays(3), licenceNumber: "M123456789", licenceImageUrl: "/api/objects/db-upload/x",
        paymentConsent: rentalPaymentConsent({ rentalTotal: 45, deposit: 150, youngRenterFee: 0 }),
      });
      check("unconfigured Stripe refuses the request with 503", refused.status === 503 && /not set up/.test(refused.json?.message ?? ""), JSON.stringify(refused.json));
    } finally { await stopServer(offPay); }

    const noKey = await startServer({
      STRIPE_API_BASE_FOR_TESTS: stub.url,
      RENTAL_ENABLED: "true",
      STRIPE_SECRET_KEY: "sk_test_e2e_fake",
      VITE_STRIPE_PUBLIC_KEY: "",
    });
    try {
      const nk = new Session(noKey.base); await nk.login(FIXTURES.rider.email);
      const cfgNk = await nk.req("GET", "/api/payment/config");
      check("secret present, client key absent → enabled true, cardOnFileEnabled false", cfgNk.json?.enabled === true && cfgNk.json?.cardOnFileEnabled === false, JSON.stringify(cfgNk.json));
    } finally { await stopServer(noKey); }

    section("List a fleet car and clear the renter's driving record");
    const handPhotos = await photos(a);
    const made = await a.req("POST", "/api/admin/rental/cars", {
      make: "Honda", model: "Civic", year: new Date().getUTCFullYear() - 1, color: "Blue", licensePlate: "PGR7511",
      dailyPrice: 45, deposit: 150, milesPerDay: 100, extraMileFee: 0.5, lateHourFee: 12,
      weeklyDriverRent: 260,
    });
    const carId = made.json?.id; carIds.push(carId);
    check("fleet car created", made.status === 200, JSON.stringify(made.json?.message));
    await a.req("PATCH", `/api/admin/rental/cars/${carId}`, {
      vin: "2HGFC2F59JH000075", photos: handPhotos, inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
      pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" }, status: "listed",
    });
    await a.req("POST", `/api/admin/rental/renters/${FIXTURES.rider.id}/record`, { result: "cleared" });

    section("Shown = chargeable: exact preferred id; no Stripe default/first fallback");
    stub.state.dualCards = true;
    const methodsDual = await r.req("GET", "/api/payment/methods");
    check("chargeablePaymentMethodId is users.stripePaymentMethodId (not Stripe default)",
      methodsDual.status === 200
      && methodsDual.json?.chargeablePaymentMethodId === "pm_e2e_rent75"
      && methodsDual.json?.chargeableCard?.last4 === "4242"
      && methodsDual.json?.defaultPaymentMethodId === "pm_e2e_rent75"
      && methodsDual.json?.methods?.find((m) => m.id === "pm_e2e_rent75")?.last4 === "4242",
      JSON.stringify(methodsDual.json));
    stub.state.dualCards = false;

    // Preferred unset: methods list still has cards; rental chargeable must be null.
    await db.query("UPDATE users SET stripe_payment_method_id=NULL WHERE id=$1", [FIXTURES.rider.id]);
    stub.state.dualCards = true;
    const methodsNoPref = await r.req("GET", "/api/payment/methods");
    check("preferred unset → chargeablePaymentMethodId null (no default/first fallback)",
      methodsNoPref.status === 200
      && methodsNoPref.json?.chargeablePaymentMethodId === null
      && methodsNoPref.json?.chargeableCard === null
      && (methodsNoPref.json?.methods?.length ?? 0) >= 1
      && methodsNoPref.json?.defaultPaymentMethodId === "pm_stripe_default",
      JSON.stringify(methodsNoPref.json));
    stub.state.dualCards = false;
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);

    section("FAIL CLOSED: Stripe listing outage refuses request (no empty last4 soft-fail)");
    stub.state.outageList = true;
    const outageBook = await rentBookWithConsent(r, {
      carId, startsAt: inDays(2), endsAt: inDays(3), licenceNumber: "M123456789", licenceImageUrl: await upload(r),
    });
    check("outage refuses request with temporary-unavailable 503",
      outageBook.status === 503 && /temporarily unavailable/i.test(outageBook.json?.message ?? ""),
      JSON.stringify(outageBook.json));
    stub.state.outageList = false;

    section("No card / expired / wrong consent / recorded consent with server stamp");
    const from = inDays(3), to = new Date(new Date(from).getTime() + 50 * 3600_000).toISOString();
    await db.query("UPDATE users SET stripe_customer_id=NULL, stripe_payment_method_id=NULL WHERE id=$1", [FIXTURES.rider.id]);
    const noCard = await rentBookWithConsent(r, { carId, startsAt: from, endsAt: to, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    check("no saved card refuses the request", noCard.status === 400 || noCard.status === 409 || /Add a payment card/.test(noCard.json?.message ?? ""), JSON.stringify(noCard.json));

    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_expired' WHERE id=$1", [FIXTURES.rider.id]);
    stub.state.expired = true;
    const expiredBook = await rentBookWithConsent(r, { carId, startsAt: from, endsAt: to, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    check("expired card refused server-side", expiredBook.status === 400 && /expired/i.test(expiredBook.json?.message ?? ""), JSON.stringify(expiredBook.json));
    stub.state.expired = false;
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);

    const methods = await r.req("GET", "/api/payment/methods");
    check("payment methods returns the stubbed masked card", methods.status === 200 && methods.json?.methods?.[0]?.last4 === "4242", JSON.stringify(methods.json));

    const q = await r.req("POST", "/api/rent/quote", { carId, startsAt: from, endsAt: to });
    check("quote is $135 + $150 deposit", q.status === 200 && q.json?.quote?.rentalTotal === 135 && q.json?.quote?.deposit === 150, JSON.stringify(q.json?.quote));
    const licence = await upload(r);
    // Plant client last4/time — server must overwrite.
    const booked = await r.req("POST", "/api/rent/bookings", {
      carId, startsAt: from, endsAt: to, licenceNumber: "M123456789", licenceImageUrl: licence,
      paymentConsent: {
        ...rentalPaymentConsent(q.json.quote, { cardLast4: "9999", cardBrand: "amex", acceptedAt: "2020-01-01T00:00:00.000Z" }),
      },
    });
    check("request records consent for exact amounts", booked.status === 200 && booked.json?.paymentConsent?.rentalTotal === 135 && booked.json?.paymentConsent?.deposit === 150, JSON.stringify(booked.json?.paymentConsent));
    check("consent card identity is server-stamped (not client 9999/amex/2020)",
      booked.json?.paymentConsent?.cardLast4 === "4242"
      && booked.json?.paymentConsent?.cardBrand === "visa"
      && booked.json?.paymentConsent?.paymentMethodId === "pm_e2e_rent75"
      && booked.json?.paymentConsent?.acceptedAt !== "2020-01-01T00:00:00.000Z"
      && Date.parse(booked.json?.paymentConsent?.acceptedAt) > Date.parse("2024-01-01"),
      JSON.stringify(booked.json?.paymentConsent));
    const bookingId = booked.json?.id;
    check("confirm works after consent", (await a.req("POST", `/api/admin/rental/bookings/${bookingId}/confirm`)).status === 200);

    section("Setup-unavailable server: valid saved card still books");
    const setupOff = await startServer({
      STRIPE_API_BASE_FOR_TESTS: stub.url,
      RENTAL_ENABLED: "true",
      STRIPE_SECRET_KEY: "sk_test_e2e_fake",
      VITE_STRIPE_PUBLIC_KEY: "",
    });
    try {
      const so = new Session(setupOff.base); await so.login(FIXTURES.rider.email);
      const sa = new Session(setupOff.base); await sa.login(FIXTURES.admin.email);
      const fromSu = inDays(40), toSu = inDays(41);
      const bookedSu = await rentBookWithConsent(so, { carId, startsAt: fromSu, endsAt: toSu, licenceNumber: "M123456789", licenceImageUrl: await upload(so) });
      check("valid card books while cardOnFileEnabled is false", bookedSu.status === 200 && bookedSu.json?.paymentConsent?.cardLast4 === "4242", JSON.stringify(bookedSu.json?.message ?? bookedSu.json?.paymentConsent));
      if (bookedSu.json?.id) await sa.req("POST", `/api/admin/rental/bookings/${bookedSu.json.id}/decline`, { reason: "TEST specimen cleanup" });
    } finally { await stopServer(setupOff); }

    section("Collection: charge + hold; decline recovery on My rentals");
    stub.state.mode = "decline";
    const declined = await a.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("declined card refuses hand-over", declined.status === 402 && /could not be charged/i.test(declined.json?.message ?? ""), JSON.stringify(declined.json));
    const mineFailed = ((await r.req("GET", "/api/rent/bookings")).json ?? []).find((b) => b.id === bookingId);
    check("My rentals surfaces paymentError for recovery", !!mineFailed?.paymentError && /Rental charge declined/.test(mineFailed.paymentError), JSON.stringify(mineFailed?.paymentError));
    check("car never left the lot", mineFailed?.status === "confirmed", mineFailed?.status);

    stub.state.mode = "succeed";
    const collect = await a.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("collection charges rental $135.00 and holds deposit $150.00", collect.status === 200 && collect.json?.status === "collected"
      && stub.charged(bookingId, "rental_rental").length === 1
      && stub.charged(bookingId, "rental_rental")[0].pi.amount === 13500
      && stub.charged(bookingId, "rental_deposit").length === 1
      && stub.charged(bookingId, "rental_deposit")[0].pi.amount === 15000
      && stub.charged(bookingId, "rental_deposit")[0].pi.status === "requires_capture",
    JSON.stringify({ status: collect.json?.status, creates: stub.state.creates.filter((c) => c.pi.metadata?.rentalBookingId === bookingId).map((c) => [c.pi.metadata.type, c.pi.amount, c.outcome]) }));
    check("collectionConsent is desk record with exact amounts (not renter consent kind)",
      collect.json?.collectionConsent?.kind === "collection"
      && collect.json?.collectionConsent?.rentalTotal === 135
      && collect.json?.collectionConsent?.deposit === 150
      && !!collect.json?.collectionConsent?.actorId,
      JSON.stringify(collect.json?.collectionConsent));

    const again = await a.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    // Already collected → 409 at the door, or 200 returning the same row; either way charges stay once.
    check("idempotent second hand-over does not double charge",
      (again.status === 200 || again.status === 409)
      && stub.charged(bookingId, "rental_rental").length === 1
      && stub.charged(bookingId, "rental_deposit").length === 1,
      `${again.status} charges ${stub.charged(bookingId, "rental_rental").length} ${again.json?.message ?? ""}`);

    section("Return with $0 extras: deposit hold released (not refunded)");
    const cleanReturn = await a.req("POST", `/api/admin/rental/bookings/${bookingId}/return`, { odometer: 10200, photos: handPhotos });
    check("clean return closes with full deposit released", cleanReturn.status === 200 && (cleanReturn.json?.status === "closed" || cleanReturn.json?.status === "returned"), JSON.stringify({ s: cleanReturn.json?.status, settle: cleanReturn.json?.settlement }));
    const settled = cleanReturn.json?.status === "closed" ? cleanReturn : await a.req("POST", `/api/admin/rental/bookings/${bookingId}/settle`);
    check("settlement releases the uncaptured hold (cancel), no Stripe refund of the hold", settled.json?.status === "closed" && settled.json?.settlement?.depositReleased === 150 && settled.json?.settlement?.fromDeposit === 0
      && stub.state.cancels.length === 1 && stub.state.cancels[0].amount === 15000
      && stub.state.refunds.length === 0,
    JSON.stringify({ settle: settled.json?.settlement, cancels: stub.state.cancels, refunds: stub.state.refunds }));

    section("Partial capture with INDEPENDENT exact figures");
    const from2 = inDays(10), to2 = inDays(12);
    const licence2 = await upload(r);
    const b2 = await rentBookWithConsent(r, { carId, startsAt: from2, endsAt: to2, licenceNumber: "M123456789", licenceImageUrl: licence2 });
    check("second rental requested", b2.status === 200, JSON.stringify(b2.json?.message));
    const id2 = b2.json?.id;
    const days2 = b2.json?.days ?? 2;
    await a.req("POST", `/api/admin/rental/bookings/${id2}/confirm`);
    const beforeCreates = stub.state.creates.length;
    await a.req("POST", `/api/admin/rental/bookings/${id2}/collect`, { odometer: 20000, photos: handPhotos });
    check("second collection charged once", stub.state.creates.length === beforeCreates + 2);
    const damage2 = 80;
    const milesAllowed2 = 100 * days2;
    const expected2 = expectSettlement({
      milesAllowed: milesAllowed2, extraMileFee: 0.5, lateHourFee: 12, deposit: 150,
      milesDriven: 400, lateHours: 0, damage: damage2,
    });
    const back2 = await a.req("POST", `/api/admin/rental/bookings/${id2}/return`, {
      odometer: 20400, photos: handPhotos, damageAmount: damage2, damageNote: "TEST scratch on bumper — specimen only",
    });
    const closed2 = back2.json?.status === "closed" ? back2 : await a.req("POST", `/api/admin/rental/bookings/${id2}/settle`);
    const s2 = closed2.json?.settlement;
    check("independent settlement matches to the cent",
      closed2.status === 200 && closed2.json?.status === "closed"
      && s2?.extrasTotal === expected2.extrasTotal
      && s2?.fromDeposit === expected2.fromDeposit
      && s2?.depositReleased === expected2.depositReleased
      && s2?.beyondDeposit === expected2.beyondDeposit
      && s2?.extraMilesCharge === expected2.extraMilesCharge,
      JSON.stringify({ expected: expected2, got: s2 }));
    const cap = stub.state.captures.find((c) => stub.charged(id2, "rental_deposit").some((d) => d.pi.id === c.id));
    check("deposit partially captured for extras; not called a refund",
      cap && cap.amount === Math.round(expected2.fromDeposit * 100),
      JSON.stringify({ expectedCents: Math.round(expected2.fromDeposit * 100), captures: stub.state.captures, refunds: stub.state.refunds }));

    section("Beyond-deposit charge with independent figures");
    const fromBd = inDays(50), toBd = inDays(51);
    const bBd = await rentBookWithConsent(r, { carId, startsAt: fromBd, endsAt: toBd, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    const idBd = bBd.json?.id;
    const daysBd = bBd.json?.days ?? 1;
    await a.req("POST", `/api/admin/rental/bookings/${idBd}/confirm`);
    await a.req("POST", `/api/admin/rental/bookings/${idBd}/collect`, { odometer: 50000, photos: handPhotos });
    const damageBd = 200;
    const expectedBd = expectSettlement({
      milesAllowed: 100 * daysBd, extraMileFee: 0.5, lateHourFee: 12, deposit: 150,
      milesDriven: 50, lateHours: 0, damage: damageBd,
    });
    check("specimen expects beyond-deposit > 0", expectedBd.beyondDeposit > 0, JSON.stringify(expectedBd));
    const backBd = await a.req("POST", `/api/admin/rental/bookings/${idBd}/return`, {
      odometer: 50050, photos: handPhotos, damageAmount: damageBd, damageNote: "TEST beyond deposit — specimen only",
    });
    const closedBd = backBd.json?.status === "closed" ? backBd : await a.req("POST", `/api/admin/rental/bookings/${idBd}/settle`);
    const sBd = closedBd.json?.settlement;
    check("beyond-deposit settlement matches independent math",
      closedBd.json?.status === "closed"
      && sBd?.beyondDeposit === expectedBd.beyondDeposit
      && sBd?.fromDeposit === expectedBd.fromDeposit
      && sBd?.extrasTotal === expectedBd.extrasTotal,
      JSON.stringify({ expected: expectedBd, got: sBd }));
    const extrasCharge = stub.charged(idBd, "rental_extras");
    check("beyond-deposit charged to the card to the cent",
      extrasCharge.length === 1 && extrasCharge[0].pi.amount === Math.round(expectedBd.beyondDeposit * 100),
      JSON.stringify(extrasCharge.map((c) => [c.pi.amount, c.outcome])));

    section("Failed settlement: exact failed state, then retry exact cents + money-once");
    const fromFs = inDays(60), toFs = inDays(61);
    const bFs = await rentBookWithConsent(r, { carId, startsAt: fromFs, endsAt: toFs, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    const idFs = bFs.json?.id;
    const daysFs = bFs.json?.days ?? 1;
    await a.req("POST", `/api/admin/rental/bookings/${idFs}/confirm`);
    await a.req("POST", `/api/admin/rental/bookings/${idFs}/collect`, { odometer: 60000, photos: handPhotos });
    const damageFs = 200;
    const expectedFs = expectSettlement({
      milesAllowed: 100 * daysFs, extraMileFee: 0.5, lateHourFee: 12, deposit: 150,
      milesDriven: 50, lateHours: 0, damage: damageFs,
    });
    check("failed-settlement specimen expects beyond-deposit to the cent", expectedFs.beyondDeposit === 50, JSON.stringify(expectedFs));
    const extrasBeforeFs = stub.charged(idFs, "rental_extras").length;
    stub.state.declinePurpose = "rental_extras";
    const backFs = await a.req("POST", `/api/admin/rental/bookings/${idFs}/return`, {
      odometer: 60050, photos: handPhotos, damageAmount: damageFs, damageNote: "TEST settlement fail — specimen only",
    });
    stub.state.declinePurpose = null;
    check("failed settlement leaves status=returned, paymentStatus=failed, Settlement failed…",
      backFs.status === 200
      && backFs.json?.status === "returned"
      && backFs.json?.paymentStatus === "failed"
      && /Settlement failed/i.test(backFs.json?.paymentError ?? "")
      && backFs.json?.settlement?.beyondDeposit === expectedFs.beyondDeposit
      && backFs.json?.settlement?.fromDeposit === expectedFs.fromDeposit
      && backFs.json?.settlement?.extrasTotal === expectedFs.extrasTotal
      && stub.charged(idFs, "rental_extras").length === extrasBeforeFs,
      JSON.stringify({ status: backFs.json?.status, ps: backFs.json?.paymentStatus, err: backFs.json?.paymentError, settle: backFs.json?.settlement }));
    const retry = await a.req("POST", `/api/admin/rental/bookings/${idFs}/settle`);
    const extrasFs = stub.charged(idFs, "rental_extras");
    check("settle retry closes once with beyond-deposit exact cents and money-once",
      retry.status === 200
      && retry.json?.status === "closed"
      && retry.json?.paymentStatus === "settled"
      && retry.json?.settlement?.beyondDeposit === expectedFs.beyondDeposit
      && extrasFs.length === extrasBeforeFs + 1
      && extrasFs[extrasFs.length - 1].pi.amount === Math.round(expectedFs.beyondDeposit * 100),
      JSON.stringify({ status: retry.json?.status, settle: retry.json?.settlement, extras: extrasFs.map((c) => c.pi.amount) }));
    const retry2 = await a.req("POST", `/api/admin/rental/bookings/${idFs}/settle`);
    check("second settle does not charge beyond-deposit again",
      retry2.status === 200
      && retry2.json?.status === "closed"
      && stub.charged(idFs, "rental_extras").length === extrasBeforeFs + 1,
      `${retry2.json?.status} extras=${stub.charged(idFs, "rental_extras").length}`);

    section("Charged rental then deposit-hold decline: cancel refunds the charge to the cent");
    // Independent specimen: 50 hours → 3 days × $45 = $135.00 (not derived from server after the fact).
    const from3 = inDays(20), to3 = new Date(new Date(from3).getTime() + 50 * 3600_000).toISOString();
    const expectedRentalCents3 = 13500;
    const b3 = await rentBookWithConsent(r, { carId, startsAt: from3, endsAt: to3, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    const id3 = b3.json?.id;
    check("refund specimen booked at independent $135.00", Number(b3.json?.rentalTotal) === 135, JSON.stringify(b3.json?.rentalTotal));
    await a.req("POST", `/api/admin/rental/bookings/${id3}/confirm`);
    const refundsBefore = stub.state.refunds.length;
    stub.state.declineAfterSucceedsForBooking = id3;
    stub.state.mode = "succeed";
    const half = await a.req("POST", `/api/admin/rental/bookings/${id3}/collect`, { odometer: 30000, photos: handPhotos });
    stub.state.declineAfterSucceedsForBooking = null;
    stub.state.mode = "succeed";
    check("rental charged but deposit hold declined — car stays", half.status === 402 && /deposit could not be held/i.test(half.json?.message ?? ""), JSON.stringify(half.json));
    const halfRow = ((await r.req("GET", "/api/rent/bookings")).json ?? []).find((b) => b.id === id3);
    check("My rentals shows deposit-hold decline for recovery", /Deposit hold declined/.test(halfRow?.paymentError ?? ""), halfRow?.paymentError);
    check("exactly one rental charge and no successful deposit hold", stub.charged(id3, "rental_rental").length === 1 && stub.charged(id3, "rental_deposit").length === 0,
      JSON.stringify(stub.state.creates.filter((c) => c.pi.metadata?.rentalBookingId === id3).map((c) => [c.pi.metadata.type, c.outcome])));
    check("captured rental charge was $135.00 to the cent", stub.charged(id3, "rental_rental")[0]?.pi.amount === expectedRentalCents3);
    const cancelled = await r.req("POST", `/api/rent/bookings/${id3}/cancel`, { reason: "TEST specimen — card declined on deposit" });
    const refund = stub.state.refunds[stub.state.refunds.length - 1];
    check("cancel after partial collection money refunds the captured rental charge", cancelled.status === 200 && (cancelled.json?.paymentStatus === "refunded" || cancelled.json?.status === "cancelled"),
      JSON.stringify({ st: cancelled.json?.status, ps: cancelled.json?.paymentStatus, refunds: stub.state.refunds.slice(refundsBefore) }));
    check("refund amount equals independent $135.00 captured rental (not server-derived)",
      stub.state.refunds.length === refundsBefore + 1
      && refund?.payment_intent === stub.charged(id3, "rental_rental")[0]?.pi.id
      && refund?.amount === expectedRentalCents3,
      JSON.stringify({ refund, expectedRentalCents3 }));

    check("first booking's deposit hold was released via cancel, never refunded",
      stub.state.refunds.every((rf) => rf.payment_intent !== stub.charged(bookingId, "rental_deposit")[0]?.pi.id),
      JSON.stringify({ refunds: stub.state.refunds, firstDeposit: stub.charged(bookingId, "rental_deposit")[0]?.pi.id }));

    section("Complete driver money path: consent + first-week charge once");
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);
    const d = new Session(srv.base); await d.login(FIXTURES.driver.email);
    // Fixture driver may lack a licence photo — upload one (same as journey 31).
    const driverLicence = await upload(d);
    const putLic = await d.req("PUT", "/api/driver/profile", { licenseImageUrl: driverLicence, licenseNumber: "D75TEST001" });
    if (putLic.status !== 200) {
      await db.query("UPDATE driver_profiles SET license_image_url=$2, license_number=COALESCE(license_number,'D75TEST001') WHERE user_id=$1", [FIXTURES.driver.id, driverLicence]);
    }
    // Clear any leftover open assignment from a prior run.
    await db.query("UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup' WHERE driver_user_id=$1 AND status IN ('requested','assigned','active')", [FIXTURES.driver.id]).catch(() => {});
    const fromD = inDays(70);
    const asked = await d.req("POST", "/api/driver/fleet-car/request", {
      carId, startsAt: fromD, weeks: 1,
      paymentConsent: driverRentPaymentConsent(260, 1, false, { cardLast4: "9999", acceptedAt: "2020-01-01T00:00:00.000Z" }),
    });
    check("driver request records server-stamped consent",
      asked.status === 200
      && asked.json?.paymentConsent?.weeklyRent === 260
      && asked.json?.paymentConsent?.cardLast4 === "4242"
      && asked.json?.paymentConsent?.paymentMethodId === "pm_e2e_rent75"
      && asked.json?.paymentConsent?.acceptedAt !== "2020-01-01T00:00:00.000Z",
      JSON.stringify(asked.json?.message ?? asked.json?.paymentConsent));
    const aId = asked.json?.id;
    if (aId) assignmentIds.push(aId);
    if (asked.status === 200 && aId) {
      check("admin assigns", (await a.req("POST", `/api/admin/rental/assignments/${aId}/assign`)).status === 200);
      const beforeDriverCharges = stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined").length;
      const hand = await a.req("POST", `/api/admin/rental/assignments/${aId}/handover`, { odometer: 70000, photos: handPhotos });
      const driverCharges = stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined");
      check("handover charges first week $260.00 once",
        hand.status === 200 && hand.json?.status === "active"
        && driverCharges.length === beforeDriverCharges + 1
        && driverCharges[driverCharges.length - 1].pi.amount === 26000,
        JSON.stringify({ status: hand.status, body: hand.json?.message ?? hand.json?.status, amounts: driverCharges.map((c) => c.pi.amount) }));
      const hand2 = await a.req("POST", `/api/admin/rental/assignments/${aId}/handover`, { odometer: 70000, photos: handPhotos });
      const driverChargesAfter = stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined");
      check("second handover does not double-charge weekly rent",
        driverChargesAfter.length === driverCharges.length,
        `${hand2.status} charges ${driverChargesAfter.length}`);
    }

    section("Expired card refused for driver request");
    if (aId) {
      const took = await a.req("POST", `/api/admin/rental/assignments/${aId}/take-back`, { odometer: 70100, photos: handPhotos });
      if (took.status !== 200) {
        // Ensure the fleet car is free for later public-rental legs even if take-back refuses.
        await db.query(
          "UPDATE driver_car_assignments SET status='returned', updated_at=NOW() WHERE id=$1 AND status IN ('requested','assigned','active')",
          [aId],
        ).catch(() => {});
        await db.query("UPDATE rental_cars SET status='listed' WHERE id=$1", [carId]).catch(() => {});
      }
      await d.req("POST", "/api/driver/fleet-car/cancel").catch(() => {});
    }
    // Hard guarantee: no open assignment still holds this car before public rental resumes.
    await db.query(
      "UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup before public rental' WHERE car_id=$1 AND status IN ('requested','assigned','active')",
      [carId],
    ).catch(() => {});
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_expired' WHERE id=$1", [FIXTURES.driver.id]);
    stub.state.expired = true;
    const expiredDriver = await d.req("POST", "/api/driver/fleet-car/request", {
      carId, startsAt: inDays(90), weeks: 1,
      paymentConsent: driverRentPaymentConsent(260, 1, false),
    });
    check("driver expired card refused server-side", expiredDriver.status === 400 && /expired/i.test(expiredDriver.json?.message ?? ""), JSON.stringify(expiredDriver.json));
    stub.state.expired = false;
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);

    section("FAIL CLOSED: driver listing outage refuses request (no empty last4 soft-fail)");
    // Stay inside the 90-day ask window so a soft-fail empty identity cannot hide behind a window refusal.
    stub.state.outageList = true;
    const outageDriver = await d.req("POST", "/api/driver/fleet-car/request", {
      carId, startsAt: inDays(85), weeks: 1,
      paymentConsent: driverRentPaymentConsent(260, 1, false),
    });
    check("driver outage refuses request with temporary-unavailable 503",
      outageDriver.status === 503 && /temporarily unavailable/i.test(outageDriver.json?.message ?? ""),
      JSON.stringify(outageDriver.json));
    stub.state.outageList = false;

    section("CONSENTED = CHARGED: changed card before collection refuses until fresh consent");
    // Stay inside MAX_BOOK_AHEAD_DAYS (90); avoid windows used above (3,10–12,20,40,50,60,70).
    const fromCc = inDays(75), toCc = inDays(76);
    const bCc = await rentBookWithConsent(r, { carId, startsAt: fromCc, endsAt: toCc, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    const idCc = bCc.json?.id;
    check("changed-card specimen requested with pm_e2e_rent75", bCc.status === 200 && bCc.json?.paymentConsent?.paymentMethodId === "pm_e2e_rent75", JSON.stringify(bCc.json?.paymentConsent));
    await a.req("POST", `/api/admin/rental/bookings/${idCc}/confirm`);
    // Preferred card changed; consented card removed from Stripe list → refuse.
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75_b' WHERE id=$1", [FIXTURES.rider.id]);
    stub.state.onlyPmId = "pm_e2e_rent75_b";
    const collectCc = await a.req("POST", `/api/admin/rental/bookings/${idCc}/collect`, { odometer: 80000, photos: handPhotos });
    check("collection refuses when consented card is gone (fresh consent needed)",
      collectCc.status === 409 && /saved card changed since you consented|Confirm the rental charge/i.test(collectCc.json?.message ?? ""),
      JSON.stringify(collectCc.json));
    const mineCc = ((await r.req("GET", "/api/rent/bookings")).json ?? []).find((b) => b.id === idCc);
    check("My rentals surfaces consent-mismatch for recovery", /saved card changed|Confirm the rental charge/i.test(mineCc?.paymentError ?? ""), mineCc?.paymentError);
    // Fresh consent for the replacement card.
    const refreshed = await r.req("POST", `/api/rent/bookings/${idCc}/payment-consent`, {
      paymentConsent: rentalPaymentConsent({ rentalTotal: Number(bCc.json.rentalTotal), deposit: Number(bCc.json.deposit), youngRenterFee: Number(bCc.json.youngRenterFee ?? 0) }),
    });
    check("fresh consent stamps the replacement card",
      refreshed.status === 200
      && refreshed.json?.paymentConsent?.paymentMethodId === "pm_e2e_rent75_b"
      && refreshed.json?.paymentConsent?.cardLast4 === "5555",
      JSON.stringify(refreshed.json?.paymentConsent ?? refreshed.json));
    const collectOk = await a.req("POST", `/api/admin/rental/bookings/${idCc}/collect`, { odometer: 80000, photos: handPhotos });
    check("collection succeeds after fresh consent for replacement card",
      collectOk.status === 200 && collectOk.json?.status === "collected"
      && stub.charged(idCc, "rental_rental").length === 1,
      JSON.stringify({ status: collectOk.status, body: collectOk.json?.message ?? collectOk.json?.status }));
    // Settlement beyond-deposit: change card again → refuse.
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);
    stub.state.onlyPmId = "pm_e2e_rent75";
    const backCc = await a.req("POST", `/api/admin/rental/bookings/${idCc}/return`, {
      odometer: 80050, photos: handPhotos, damageAmount: 200, damageNote: "TEST changed card at settlement — specimen",
    });
    check("settlement beyond-deposit refuses when consented card is gone",
      backCc.status === 200
      && backCc.json?.status === "returned"
      && backCc.json?.paymentStatus === "failed"
      && /saved card changed|Confirm the rental charge|temporarily unavailable/i.test(backCc.json?.paymentError ?? ""),
      JSON.stringify({ status: backCc.json?.status, err: backCc.json?.paymentError }));
    // Close the returned booking so it no longer HOLDS_THE_CAR across now→driver-start
    // (hand-over refuses "booked before this driver's start" while returned). The
    // refuse assertion above already proved consented≠charged; this is cleanup only.
    await db.query(
      "UPDATE rental_bookings SET status='closed', payment_status='failed', updated_at=NOW() WHERE id=$1 AND status='returned'",
      [idCc],
    );
    stub.state.onlyPmId = null;
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);

    section("Driver changed card before hand-over refuses until fresh consent");
    await d.req("POST", "/api/driver/fleet-car/cancel").catch(() => {});
    await db.query("UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup' WHERE driver_user_id=$1 AND status IN ('requested','assigned','active')", [FIXTURES.driver.id]).catch(() => {});
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);
    stub.state.onlyPmId = "pm_e2e_rent75";
    const askedCc = await d.req("POST", "/api/driver/fleet-car/request", {
      carId, startsAt: inDays(82), weeks: 1,
      paymentConsent: driverRentPaymentConsent(260, 1, false),
    });
    const aIdCc = askedCc.json?.id;
    if (aIdCc) assignmentIds.push(aIdCc);
    check("driver request for changed-card leg", askedCc.status === 200 && askedCc.json?.paymentConsent?.paymentMethodId === "pm_e2e_rent75", JSON.stringify(askedCc.json?.message ?? askedCc.json?.paymentConsent));
    if (askedCc.status === 200 && aIdCc) {
      await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/assign`);
      await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75_b' WHERE id=$1", [FIXTURES.driver.id]);
      stub.state.onlyPmId = "pm_e2e_rent75_b";
      const handCc = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/handover`, { odometer: 90000, photos: handPhotos });
      check("driver hand-over refuses when consented card is gone",
        handCc.status === 402 || handCc.status === 409,
        JSON.stringify({ status: handCc.status, msg: handCc.json?.message }));
      check("refusal names fresh consent / card change",
        /saved card changed since you consented|Confirm the weekly rent|could not be charged/i.test(handCc.json?.message ?? ""),
        handCc.json?.message);
      const refreshedD = await d.req("POST", "/api/driver/fleet-car/payment-consent", {
        paymentConsent: driverRentPaymentConsent(260, 1, false),
      });
      check("driver fresh consent stamps replacement card",
        refreshedD.status === 200 && refreshedD.json?.paymentConsent?.paymentMethodId === "pm_e2e_rent75_b",
        JSON.stringify(refreshedD.json?.paymentConsent ?? refreshedD.json));
      const handOk = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/handover`, { odometer: 90000, photos: handPhotos });
      check("driver hand-over succeeds after fresh consent",
        handOk.status === 200 && handOk.json?.status === "active",
        JSON.stringify({ status: handOk.status, body: handOk.json?.message ?? handOk.json?.status }));
      await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/take-back`, { odometer: 90100, photos: handPhotos }).catch(() => {});
    }
    stub.state.onlyPmId = null;
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);

    section("Chromium UI: masked card, gates, consent, My rentals recovery");
    // Car must be free of driver assignments and preferred card restored for the panel.
    await db.query(
      "UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup before UI' WHERE car_id=$1 AND status IN ('requested','assigned','active')",
      [carId],
    ).catch(() => {});
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);
    stub.state.onlyPmId = null;
    stub.state.dualCards = false;
    stub.state.outageList = false;
    const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
    let browser;
    try {
      browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), args: ["--no-sandbox", "--no-proxy-server"] });
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await page.goto(srv.base + "/login", { waitUntil: "domcontentloaded" });
      const loginStatus = await page.evaluate(async ({ email, password }) => {
        await fetch("/api/csrf", { credentials: "include" });
        const t = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        return (await fetch("/api/auth/email-login", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(t) },
          body: JSON.stringify({ email, password }),
          credentials: "include",
        })).status;
      }, { email: FIXTURES.rider.email, password: PASSWORD });
      check("UI rider login", loginStatus === 200, String(loginStatus));
      // Wait until the session answers (layout-audit pattern) — login 200 alone
      // is not enough for the next page load to count as signed in.
      const live = await page.evaluate(async () => {
        for (let i = 0; i < 40; i++) {
          const r = await fetch("/api/auth/user", { credentials: "include" }).catch(() => null);
          if (r && r.status === 200) return i;
          await new Promise((res) => setTimeout(res, 250));
        }
        return -1;
      });
      check("UI session is live for /api/auth/user", live >= 0, `live=${live}`);
      // Free window inside 90 days that does not overlap journey specimens.
      const uiFrom = inDays(45);
      const uiTo = inDays(46);
      const uiFromLocal = new Date(new Date(uiFrom).getTime() - new Date(uiFrom).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      const uiToLocal = new Date(new Date(uiTo).getTime() - new Date(uiTo).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      await page.goto(`${srv.base}/rent?from=${encodeURIComponent(uiFromLocal)}&to=${encodeURIComponent(uiToLocal)}&car=${encodeURIComponent(carId)}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="rent-page"]', { timeout: 20000 });
      check("UI rent page loads", await page.locator('[data-testid="rent-page"]').count() > 0);
      // Open the request form (URL ?car= may already open it; click if the button is still there).
      const rentBtn = page.locator(`[data-testid="button-rent-car-${carId}"]`).first();
      if (await rentBtn.count()) await rentBtn.click();
      await page.waitForSelector('[data-testid="rent-request-form"], [data-testid="rental-saved-card-panel"], [data-testid="text-rent-quote-error"]', { timeout: 20000 });
      await page.waitForSelector('[data-testid="rental-saved-card-panel"]', { timeout: 20000 });
      const gate = await page.locator('[data-testid="rental-saved-card-panel"]').getAttribute("data-gate");
      const masked = await page.locator('[data-testid="text-rental-saved-card"]').innerText().catch(() => "");
      check("UI shows ready gate with masked card", gate === "ready" && /4242/.test(masked), `gate=${gate} masked=${masked}`);
      const consentBox = page.locator('[data-testid="checkbox-rent-payment-consent"]');
      if (await consentBox.count()) {
        await consentBox.check();
        check("UI consent checkbox can be ticked", await consentBox.isChecked());
      } else {
        check("UI consent checkbox present", false, "checkbox-rent-payment-consent missing");
      }
      await page.click('[data-testid="button-rent-tab-mine"]');
      await page.waitForSelector('[data-testid="text-no-rentals"], [data-testid^="card-my-rental-"]', { timeout: 15000 });
      check("UI My rentals tab opens", true);
      // Outage gate via route mock on methods — install BEFORE reopening Find so
      // React Query cannot serve a cached ready card for the panel.
      await page.route("**/api/payment/methods", (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Payments are temporarily unavailable. Please try again in a few minutes." }),
      }));
      await page.goto(`${srv.base}/rent?from=${encodeURIComponent(uiFromLocal)}&to=${encodeURIComponent(uiToLocal)}&car=${encodeURIComponent(carId)}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="rent-page"]', { timeout: 20000 });
      const rentBtn2 = page.locator(`[data-testid="button-rent-car-${carId}"]`).first();
      if (await rentBtn2.count()) await rentBtn2.click();
      await page.waitForSelector('[data-testid="rental-saved-card-panel"]', { timeout: 20000 });
      const outageGate = await page.locator('[data-testid="rental-saved-card-panel"]').getAttribute("data-gate");
      check("UI outage gate is payments_outage", outageGate === "payments_outage", `gate=${outageGate}`);
      await ctx.close();
    } catch (e) {
      check("Chromium rental UI audit ran", false, String(e?.message ?? e).split("\n")[0]);
    } finally {
      await browser?.close().catch(() => {});
    }
  } finally {
    await stopServer(srv);
    await stub.close();
    for (const id of assignmentIds) {
      await db.query("DELETE FROM driver_rent_charges WHERE assignment_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM driver_car_assignments WHERE id=$1", [id]).catch(() => {});
    }
    for (const id of carIds) {
      await db.query("DELETE FROM rental_bookings WHERE car_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM driver_car_assignments WHERE car_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM rental_cars WHERE id=$1", [id]).catch(() => {});
    }
  }
}
