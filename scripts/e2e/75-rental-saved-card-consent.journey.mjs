import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { Session, check, section, startServer, stopServer, FIXTURES, PASSWORD, tinyPng, rentBookWithConsent, rentalPaymentConsent, driverRentPaymentConsent, settlementRecoveryPaymentConsent, driverReturnPaymentConsent } from "./harness.mjs";
import { getChromium } from "./chromeCdp.mjs";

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
        customer: body.customer, payment_method: body.payment_method || null,
        metadata: body.metadata ?? {}, created: n,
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
    // An earlier journey may have left another licence number on the rider's
    // file (journey 74 does); a changed licence resets the driving-record
    // clearance at the first request below, and no rental would be confirmed.
    // Put this journey's licence on file first, then record the clearance.
    await db.query("UPDATE rental_renters SET licence_number='M123456789' WHERE user_id=$1", [FIXTURES.rider.id]);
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
    check("renterView hides paymentMethodId (masked last4/brand only)",
      booked.json?.paymentConsent?.cardLast4 === "4242"
      && booked.json?.paymentConsent?.cardBrand === "visa"
      && booked.json?.paymentConsent?.paymentMethodId === undefined,
      JSON.stringify(booked.json?.paymentConsent));
    const bookingId = booked.json?.id;
    const adminBooked = ((await a.req("GET", "/api/admin/rental/bookings")).json ?? []).find((b) => b.id === bookingId);
    check("consent card identity is server-stamped on admin view (not client 9999/amex/2020)",
      adminBooked?.paymentConsent?.cardLast4 === "4242"
      && adminBooked?.paymentConsent?.cardBrand === "visa"
      && adminBooked?.paymentConsent?.paymentMethodId === "pm_e2e_rent75"
      && adminBooked?.paymentConsent?.acceptedAt !== "2020-01-01T00:00:00.000Z"
      && Date.parse(adminBooked?.paymentConsent?.acceptedAt) > Date.parse("2024-01-01"),
      JSON.stringify(adminBooked?.paymentConsent));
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

    section("TRUE partial capture: extras < deposit, remainder released, no refund");
    // Hardcoded 2-day window (exactly 48h) → days=2, milesAllowed=200; damage $80 only.
    const DAYS_PARTIAL = 2;
    const from2 = inDays(10), to2 = inDays(12);
    const licence2 = await upload(r);
    const b2 = await rentBookWithConsent(r, { carId, startsAt: from2, endsAt: to2, licenceNumber: "M123456789", licenceImageUrl: licence2 });
    check("partial-capture specimen requested at hardcoded 2 days", b2.status === 200 && b2.json?.days === DAYS_PARTIAL, JSON.stringify({ days: b2.json?.days, msg: b2.json?.message }));
    const id2 = b2.json?.id;
    await a.req("POST", `/api/admin/rental/bookings/${id2}/confirm`);
    const beforeCreates = stub.state.creates.length;
    await a.req("POST", `/api/admin/rental/bookings/${id2}/collect`, { odometer: 20000, photos: handPhotos });
    check("partial-capture collection charged once", stub.state.creates.length === beforeCreates + 2);
    const damage2 = 80;
    const expected2 = expectSettlement({
      milesAllowed: 100 * DAYS_PARTIAL, extraMileFee: 0.5, lateHourFee: 12, deposit: 150,
      milesDriven: 50, lateHours: 0, damage: damage2,
    });
    check("true partial specimen: extras $80 < deposit $150 → released $70, beyond $0",
      expected2.extrasTotal === 80 && expected2.fromDeposit === 80 && expected2.depositReleased === 70 && expected2.beyondDeposit === 0,
      JSON.stringify(expected2));
    const cancelsBeforePartial = stub.state.cancels.length;
    const refundsBeforePartial = stub.state.refunds.length;
    const back2 = await a.req("POST", `/api/admin/rental/bookings/${id2}/return`, {
      odometer: 20050, photos: handPhotos, damageAmount: damage2, damageNote: "TEST partial capture scratch — specimen only",
    });
    const closed2 = back2.json?.status === "closed" ? back2 : await a.req("POST", `/api/admin/rental/bookings/${id2}/settle`);
    const s2 = closed2.json?.settlement;
    check("true partial capture settlement matches to the cent",
      closed2.status === 200 && closed2.json?.status === "closed"
      && s2?.extrasTotal === 80
      && s2?.fromDeposit === 80
      && s2?.depositReleased === 70
      && s2?.beyondDeposit === 0,
      JSON.stringify({ expected: expected2, got: s2 }));
    const cap = stub.state.captures.find((c) => stub.charged(id2, "rental_deposit").some((d) => d.pi.id === c.id));
    check("deposit partially captured $80.00; remainder released by Stripe (not a refund)",
      cap && cap.amount === 8000
      && stub.state.refunds.length === refundsBeforePartial
      && stub.charged(id2, "rental_extras").length === 0,
      JSON.stringify({ cap, cancelsDelta: stub.state.cancels.length - cancelsBeforePartial, refunds: stub.state.refunds.slice(refundsBeforePartial) }));

    section("Beyond-deposit charge with independent hardcoded figures");
    const DAYS_BD = 1;
    const fromBd = inDays(50), toBd = inDays(51);
    const bBd = await rentBookWithConsent(r, { carId, startsAt: fromBd, endsAt: toBd, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    check("beyond-deposit specimen hardcoded 1 day", bBd.status === 200 && bBd.json?.days === DAYS_BD, JSON.stringify({ days: bBd.json?.days }));
    const idBd = bBd.json?.id;
    await a.req("POST", `/api/admin/rental/bookings/${idBd}/confirm`);
    await a.req("POST", `/api/admin/rental/bookings/${idBd}/collect`, { odometer: 50000, photos: handPhotos });
    const damageBd = 200;
    const expectedBd = expectSettlement({
      milesAllowed: 100 * DAYS_BD, extraMileFee: 0.5, lateHourFee: 12, deposit: 150,
      milesDriven: 50, lateHours: 0, damage: damageBd,
    });
    check("specimen expects beyond-deposit $50.00 exactly", expectedBd.beyondDeposit === 50 && expectedBd.fromDeposit === 150, JSON.stringify(expectedBd));
    const backBd = await a.req("POST", `/api/admin/rental/bookings/${idBd}/return`, {
      odometer: 50050, photos: handPhotos, damageAmount: damageBd, damageNote: "TEST beyond deposit — specimen only",
    });
    const closedBd = backBd.json?.status === "closed" ? backBd : await a.req("POST", `/api/admin/rental/bookings/${idBd}/settle`);
    const sBd = closedBd.json?.settlement;
    check("beyond-deposit settlement matches independent math",
      closedBd.json?.status === "closed"
      && sBd?.beyondDeposit === 50
      && sBd?.fromDeposit === 150
      && sBd?.extrasTotal === 200,
      JSON.stringify({ expected: expectedBd, got: sBd }));
    const extrasCharge = stub.charged(idBd, "rental_extras");
    check("beyond-deposit charged to the card $50.00 to the cent",
      extrasCharge.length === 1 && extrasCharge[0].pi.amount === 5000,
      JSON.stringify(extrasCharge.map((c) => [c.pi.amount, c.outcome])));

    section("Failed settlement: exact failed state, then retry exact cents + money-once");
    const DAYS_FS = 1;
    const fromFs = inDays(60), toFs = inDays(61);
    const bFs = await rentBookWithConsent(r, { carId, startsAt: fromFs, endsAt: toFs, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    check("failed-settlement specimen hardcoded 1 day", bFs.status === 200 && bFs.json?.days === DAYS_FS, JSON.stringify({ days: bFs.json?.days }));
    const idFs = bFs.json?.id;
    await a.req("POST", `/api/admin/rental/bookings/${idFs}/confirm`);
    await a.req("POST", `/api/admin/rental/bookings/${idFs}/collect`, { odometer: 60000, photos: handPhotos });
    const damageFs = 200;
    const expectedFs = expectSettlement({
      milesAllowed: 100 * DAYS_FS, extraMileFee: 0.5, lateHourFee: 12, deposit: 150,
      milesDriven: 50, lateHours: 0, damage: damageFs,
    });
    check("failed-settlement specimen expects beyond-deposit $50.00", expectedFs.beyondDeposit === 50, JSON.stringify(expectedFs));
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
      && backFs.json?.settlement?.beyondDeposit === 50
      && backFs.json?.settlement?.fromDeposit === 150
      && backFs.json?.settlement?.extrasTotal === 200
      && stub.charged(idFs, "rental_extras").length === extrasBeforeFs,
      JSON.stringify({ status: backFs.json?.status, ps: backFs.json?.paymentStatus, err: backFs.json?.paymentError, settle: backFs.json?.settlement }));
    const retry = await a.req("POST", `/api/admin/rental/bookings/${idFs}/settle`);
    const extrasFs = stub.charged(idFs, "rental_extras");
    check("settle retry closes once with beyond-deposit exact cents and money-once",
      retry.status === 200
      && retry.json?.status === "closed"
      && retry.json?.paymentStatus === "settled"
      && retry.json?.settlement?.beyondDeposit === 50
      && extrasFs.length === extrasBeforeFs + 1
      && extrasFs[extrasFs.length - 1].pi.amount === 5000,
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
    check("driver view hides paymentMethodId (masked last4 only)",
      asked.status === 200
      && asked.json?.paymentConsent?.weeklyRent === 260
      && asked.json?.paymentConsent?.cardLast4 === "4242"
      && asked.json?.paymentConsent?.paymentMethodId === undefined
      && asked.json?.paymentConsent?.acceptedAt !== "2020-01-01T00:00:00.000Z",
      JSON.stringify(asked.json?.message ?? asked.json?.paymentConsent));
    const aId = asked.json?.id;
    const adminAsked = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? []).find((x) => x.id === aId);
    check("driver consent paymentMethodId server-stamped on admin view",
      adminAsked?.paymentConsent?.paymentMethodId === "pm_e2e_rent75"
      && adminAsked?.paymentConsent?.cardLast4 === "4242",
      JSON.stringify(adminAsked?.paymentConsent));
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
    const adminCcReq = ((await a.req("GET", "/api/admin/rental/bookings")).json ?? []).find((b) => b.id === idCc);
    check("changed-card specimen requested with pm_e2e_rent75 (admin)", bCc.status === 200 && adminCcReq?.paymentConsent?.paymentMethodId === "pm_e2e_rent75", JSON.stringify(adminCcReq?.paymentConsent ?? bCc.json?.paymentConsent));
    check("renter My rentals hides paymentMethodId on changed-card specimen", bCc.json?.paymentConsent?.paymentMethodId === undefined, JSON.stringify(bCc.json?.paymentConsent));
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
    check("fresh consent stamps replacement card last4 on renter view (no PM id)",
      refreshed.status === 200
      && refreshed.json?.paymentConsent?.cardLast4 === "5555"
      && refreshed.json?.paymentConsent?.paymentMethodId === undefined,
      JSON.stringify(refreshed.json?.paymentConsent ?? refreshed.json));
    const adminRefreshed = ((await a.req("GET", "/api/admin/rental/bookings")).json ?? []).find((b) => b.id === idCc);
    check("fresh consent stamps pm_e2e_rent75_b on admin",
      adminRefreshed?.paymentConsent?.paymentMethodId === "pm_e2e_rent75_b",
      JSON.stringify(adminRefreshed?.paymentConsent));
    const collectOk = await a.req("POST", `/api/admin/rental/bookings/${idCc}/collect`, { odometer: 80000, photos: handPhotos });
    const rentalPiCc = stub.charged(idCc, "rental_rental")[0]?.pi;
    check("collection succeeds after fresh consent for replacement card",
      collectOk.status === 200 && collectOk.json?.status === "collected"
      && stub.charged(idCc, "rental_rental").length === 1,
      JSON.stringify({ status: collectOk.status, body: collectOk.json?.message ?? collectOk.json?.status }));
    check("changed-card collection PaymentIntent charged pm_e2e_rent75_b",
      rentalPiCc?.payment_method === "pm_e2e_rent75_b",
      JSON.stringify(rentalPiCc));
    // Settlement beyond-deposit: change card again → refuse, then recover via fresh consent on returned.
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
    check("returned settlement still owes beyond-deposit $50.00",
      backCc.json?.settlement?.beyondDeposit === 50,
      JSON.stringify(backCc.json?.settlement));
    // Cure 4: fresh consent on RETURNED booking names exact extras still owed
    // ($200.00 extras / $150.00 from deposit / $50.00 beyond) — not the rental quote.
    const settleOwed = {
      extrasTotal: Number(backCc.json?.settlement?.extrasTotal ?? 200),
      fromDeposit: Number(backCc.json?.settlement?.fromDeposit ?? 150),
      depositReleased: Number(backCc.json?.settlement?.depositReleased ?? 0),
      beyondDeposit: Number(backCc.json?.settlement?.beyondDeposit ?? 50),
    };
    check("returned settlement still-owed figures are $200/$150/$50",
      settleOwed.extrasTotal === 200 && settleOwed.fromDeposit === 150 && settleOwed.beyondDeposit === 50,
      JSON.stringify(settleOwed));
    const wrongSettleConsent = await r.req("POST", `/api/rent/bookings/${idCc}/payment-consent`, {
      paymentConsent: rentalPaymentConsent({ rentalTotal: Number(bCc.json.rentalTotal), deposit: Number(bCc.json.deposit), youngRenterFee: Number(bCc.json.youngRenterFee ?? 0) }),
    });
    check("returned booking refuses rental-quote consent (must name settlement still owed)",
      wrongSettleConsent.status === 400
      && /extras|remaining|deposit|exactly/i.test(wrongSettleConsent.json?.message ?? ""),
      JSON.stringify(wrongSettleConsent.json));
    const refreshedSettle = await r.req("POST", `/api/rent/bookings/${idCc}/payment-consent`, {
      paymentConsent: settlementRecoveryPaymentConsent(settleOwed),
    });
    check("returned booking accepts fresh consent for settlement recovery with exact still-owed",
      refreshedSettle.status === 200
      && refreshedSettle.json?.status === "returned"
      && refreshedSettle.json?.paymentConsent?.kind === "return_settlement"
      && refreshedSettle.json?.paymentConsent?.extrasTotal === 200
      && refreshedSettle.json?.paymentConsent?.fromDeposit === 150
      && refreshedSettle.json?.paymentConsent?.beyondDeposit === 50
      && refreshedSettle.json?.paymentConsent?.cardLast4 === "4242"
      && refreshedSettle.json?.paymentConsent?.paymentMethodId === undefined,
      JSON.stringify(refreshedSettle.json?.paymentConsent ?? refreshedSettle.json));
    const adminSettleConsent = ((await a.req("GET", "/api/admin/rental/bookings")).json ?? []).find((b) => b.id === idCc);
    check("admin retains settlement recovery paymentMethodId",
      adminSettleConsent?.paymentConsent?.paymentMethodId === "pm_e2e_rent75"
      && adminSettleConsent?.paymentConsent?.beyondDeposit === 50,
      JSON.stringify(adminSettleConsent?.paymentConsent));
    const extrasBeforeSettleCc = stub.charged(idCc, "rental_extras").length;
    const settleCc = await a.req("POST", `/api/admin/rental/bookings/${idCc}/settle`);
    const extrasSettleCc = stub.charged(idCc, "rental_extras");
    check("settlement recovers after fresh consent: closed, $50.00 once on consented card",
      settleCc.status === 200
      && settleCc.json?.status === "closed"
      && settleCc.json?.paymentStatus === "settled"
      && extrasSettleCc.length === extrasBeforeSettleCc + 1
      && extrasSettleCc[extrasSettleCc.length - 1].pi.amount === 5000
      && extrasSettleCc[extrasSettleCc.length - 1].pi.payment_method === "pm_e2e_rent75",
      JSON.stringify({ status: settleCc.json?.status, extras: extrasSettleCc.map((c) => [c.pi.amount, c.pi.payment_method]) }));
    stub.state.onlyPmId = null;
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);

    section("Driver changed card before hand-over refuses until fresh consent");
    await d.req("POST", "/api/driver/fleet-car/cancel").catch(() => {});
    await db.query("UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup' WHERE driver_user_id=$1 AND status IN ('requested','assigned','active','ended')", [FIXTURES.driver.id]).catch(() => {});
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);
    stub.state.onlyPmId = "pm_e2e_rent75";
    const askedCc = await d.req("POST", "/api/driver/fleet-car/request", {
      carId, startsAt: inDays(82), weeks: 1,
      paymentConsent: driverRentPaymentConsent(260, 1, false),
    });
    const aIdCc = askedCc.json?.id;
    if (aIdCc) assignmentIds.push(aIdCc);
    const adminAskedCc = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? []).find((x) => x.id === aIdCc);
    check("driver request for changed-card leg", askedCc.status === 200 && adminAskedCc?.paymentConsent?.paymentMethodId === "pm_e2e_rent75", JSON.stringify(askedCc.json?.message ?? adminAskedCc?.paymentConsent));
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
      check("driver fresh consent stamps replacement last4 (no PM id on driver view)",
        refreshedD.status === 200 && refreshedD.json?.paymentConsent?.cardLast4 === "5555"
        && refreshedD.json?.paymentConsent?.paymentMethodId === undefined,
        JSON.stringify(refreshedD.json?.paymentConsent ?? refreshedD.json));
      const adminRefD = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? []).find((x) => x.id === aIdCc);
      check("driver fresh consent stamps pm_e2e_rent75_b on admin",
        adminRefD?.paymentConsent?.paymentMethodId === "pm_e2e_rent75_b",
        JSON.stringify(adminRefD?.paymentConsent));
      const beforeHandRent = stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined").length;
      const handOk = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/handover`, { odometer: 90000, photos: handPhotos });
      const handRentPi = stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined").slice(-1)[0]?.pi;
      check("driver hand-over succeeds after fresh consent",
        handOk.status === 200 && handOk.json?.status === "active",
        JSON.stringify({ status: handOk.status, body: handOk.json?.message ?? handOk.json?.status }));
      check("hand-over weekly rent PaymentIntent uses pm_e2e_rent75_b",
        handRentPi?.payment_method === "pm_e2e_rent75_b" && handRentPi?.amount === 26000
        && stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined").length === beforeHandRent + 1,
        JSON.stringify(handRentPi));

      section("Driver weekly after hand-over: changed card refuses until fresh consent");
      // Advance paidThrough into the past so the next week is due, with end far enough for a whole week.
      await db.query(
        "UPDATE driver_car_assignments SET paid_through = NOW() - interval '1 hour', ends_at = NOW() + interval '14 days', payment_status='paid', payment_error=NULL WHERE id=$1",
        [aIdCc],
      );
      await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);
      stub.state.onlyPmId = "pm_e2e_rent75";
      const weekRefuse = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/charge-rent`);
      check("active weekly charge refuses when consented card is gone",
        weekRefuse.status === 200
        && (weekRefuse.json?.paymentStatus === "due" || /saved card changed|Confirm the weekly rent/i.test(weekRefuse.json?.paymentError ?? "")),
        JSON.stringify({ status: weekRefuse.json?.paymentStatus, err: weekRefuse.json?.paymentError }));
      const refreshedWeek = await d.req("POST", "/api/driver/fleet-car/payment-consent", {
        paymentConsent: driverRentPaymentConsent(260, 1, false),
      });
      check("active assignment accepts fresh consent for weekly recovery",
        refreshedWeek.status === 200 && refreshedWeek.json?.status === "active",
        JSON.stringify(refreshedWeek.json?.status ?? refreshedWeek.json));
      const beforeWeek = stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined").length;
      const weekOk = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/charge-rent`);
      const weekPi = stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined").slice(-1)[0]?.pi;
      check("weekly charge recovers once at $260.00 on consented card",
        weekOk.status === 200
        && weekOk.json?.paymentStatus === "paid"
        && stub.state.creates.filter((c) => c.pi.metadata?.type === "rental_driver_rent" && c.outcome !== "declined").length === beforeWeek + 1
        && weekPi?.amount === 26000
        && weekPi?.payment_method === "pm_e2e_rent75",
        JSON.stringify({ ps: weekOk.json?.paymentStatus, err: weekOk.json?.paymentError, weekPi }));

      section("Driver weekly from-earnings: card checked before earnings taken");
      // Partial float $100.00 against $260.00 week → card remainder owed; consented card gone.
      await db.query(
        "UPDATE driver_car_assignments SET rent_from_earnings_agreed_at=NOW(), paid_through=NOW()-interval '1 hour', ends_at=NOW()+interval '14 days', payment_status='paid', payment_error=NULL WHERE id=$1",
        [aIdCc],
      );
      await db.query("UPDATE users SET virtual_card_balance='100.00', stripe_payment_method_id='pm_e2e_rent75_b' WHERE id=$1", [FIXTURES.driver.id]);
      stub.state.onlyPmId = "pm_e2e_rent75_b"; // consented weekly PM is still pm_e2e_rent75 → gone
      const balBeforeWeekEarn = (await db.query("SELECT virtual_card_balance::text AS b FROM users WHERE id=$1", [FIXTURES.driver.id])).rows[0]?.b;
      const weekEarnRefuse = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/charge-rent`);
      const balAfterWeekEarn = (await db.query("SELECT virtual_card_balance::text AS b FROM users WHERE id=$1", [FIXTURES.driver.id])).rows[0]?.b;
      check("from-earnings weekly refuses when consented card gone",
        weekEarnRefuse.status === 200
        && /saved card changed|Confirm the weekly rent/i.test(weekEarnRefuse.json?.paymentError ?? ""),
        JSON.stringify({ ps: weekEarnRefuse.json?.paymentStatus, err: weekEarnRefuse.json?.paymentError }));
      check("from-earnings weekly does not take earnings before card check — balance stays $100.00",
        balBeforeWeekEarn === "100.00" && balAfterWeekEarn === "100.00",
        JSON.stringify({ balBeforeWeekEarn, balAfterWeekEarn }));
      // Restore consented card (pm_e2e_rent75) for the next pin; keep earnings agreement.
      // Damage $75.00 with float $50.00 → card remainder $25.00 so the before-earnings pin applies.
      await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75', virtual_card_balance='50.00' WHERE id=$1", [FIXTURES.driver.id]);
      stub.state.onlyPmId = "pm_e2e_rent75";
      await d.req("POST", "/api/driver/fleet-car/payment-consent", {
        paymentConsent: driverRentPaymentConsent(260, 1, true),
      });

      section("Driver damage on take-back: changed card refuses until fresh consent");
      await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75_b', virtual_card_balance='50.00' WHERE id=$1", [FIXTURES.driver.id]);
      stub.state.onlyPmId = "pm_e2e_rent75_b"; // consented still pm_e2e_rent75 → gone; $50 float < $75 damage
      const balBeforeTake = (await db.query("SELECT virtual_card_balance::text AS b FROM users WHERE id=$1", [FIXTURES.driver.id])).rows[0]?.b;
      const takeDmg = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/takeback`, {
        odometer: 90100, photos: handPhotos, damageAmount: 75, damageNote: "TEST driver damage specimen",
      });
      check("take-back records ended with return charge failed when consented card gone",
        takeDmg.status === 200
        && takeDmg.json?.status === "ended"
        && Number(takeDmg.json?.damageAmount) === 75
        && /saved card changed|Confirm the weekly rent|Return charge failed/i.test(takeDmg.json?.paymentError ?? ""),
        JSON.stringify({ status: takeDmg.json?.status, err: takeDmg.json?.paymentError, dmg: takeDmg.json?.damageAmount }));
      const balAfterTake = (await db.query("SELECT virtual_card_balance::text AS b FROM users WHERE id=$1", [FIXTURES.driver.id])).rows[0]?.b;
      check("damage take-back does not take earnings before card check — balance stays $50.00",
        balBeforeTake === "50.00" && balAfterTake === "50.00",
        JSON.stringify({ balBeforeTake, balAfterTake, err: takeDmg.json?.paymentError, returnFromEarnings: takeDmg.json?.returnFromEarnings }));
      // Cure 4: ended Confirm card must name $75.00 damage ($50 earnings + $25 card), not weekly $260.
      const mineEnded = await d.req("GET", "/api/driver/fleet-car");
      check("myFleetCar surfaces ended assignment with returnCharge $75/$50/$25",
        mineEnded.status === 200
        && mineEnded.json?.status === "ended"
        && mineEnded.json?.returnCharge?.owedTotal === 75
        && mineEnded.json?.returnCharge?.fromEarnings === 50
        && mineEnded.json?.returnCharge?.fromCard === 25
        && mineEnded.json?.paymentConsent?.paymentMethodId === undefined
        && mineEnded.json?.damageIntentId === undefined,
        JSON.stringify({ status: mineEnded.json?.status, rc: mineEnded.json?.returnCharge, pc: mineEnded.json?.paymentConsent, dmg: mineEnded.json?.damageIntentId }));
      const wrongDmgConsent = await d.req("POST", "/api/driver/fleet-car/payment-consent", {
        paymentConsent: driverRentPaymentConsent(260, 1, true),
      });
      check("ended assignment refuses weekly-rent consent (must name return still owed)",
        wrongDmgConsent.status === 400
        && /damage|return|exactly|card charge/i.test(wrongDmgConsent.json?.message ?? ""),
        JSON.stringify(wrongDmgConsent.json));
      const refreshedDmg = await d.req("POST", "/api/driver/fleet-car/payment-consent", {
        paymentConsent: driverReturnPaymentConsent({
          damageAmount: 75, lateCharge: 0, owedTotal: 75, fromEarnings: 50, fromCard: 25,
        }),
      });
      check("ended assignment accepts fresh consent for damage recovery with exact split",
        refreshedDmg.status === 200 && refreshedDmg.json?.status === "ended"
        && refreshedDmg.json?.paymentConsent?.kind === "driver_return"
        && refreshedDmg.json?.paymentConsent?.owedTotal === 75
        && refreshedDmg.json?.paymentConsent?.fromEarnings === 50
        && refreshedDmg.json?.paymentConsent?.fromCard === 25
        && refreshedDmg.json?.paymentConsent?.paymentMethodId === undefined
        && refreshedDmg.json?.damageIntentId === undefined,
        JSON.stringify(refreshedDmg.json?.paymentConsent ?? refreshedDmg.json));
      const adminDmgConsent = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? []).find((x) => x.id === aIdCc);
      check("admin retains driver_return paymentMethodId",
        adminDmgConsent?.paymentConsent?.paymentMethodId === "pm_e2e_rent75_b"
        && adminDmgConsent?.paymentConsent?.fromCard === 25,
        JSON.stringify(adminDmgConsent?.paymentConsent));
      const beforeDmg = stub.state.creates.filter((c) => (c.pi.metadata?.type === "rental_driver_return" || c.pi.metadata?.type === "rental_driver_damage") && c.outcome !== "declined").length;
      const dmgOk = await a.req("POST", `/api/admin/rental/assignments/${aIdCc}/charge-damage`);
      const dmgPi = stub.state.creates.filter((c) => (c.pi.metadata?.type === "rental_driver_return" || c.pi.metadata?.type === "rental_driver_damage") && c.outcome !== "declined").slice(-1)[0]?.pi;
      // $50.00 from earnings + $25.00 on card = $75.00 once.
      check("damage charge recovers once at $25.00 card remainder on consented card (earnings $50.00)",
        dmgOk.status === 200
        && !!dmgOk.json?.damageIntentId
        && stub.state.creates.filter((c) => (c.pi.metadata?.type === "rental_driver_return" || c.pi.metadata?.type === "rental_driver_damage") && c.outcome !== "declined").length === beforeDmg + 1
        && dmgPi?.amount === 2500
        && dmgPi?.payment_method === "pm_e2e_rent75_b",
        JSON.stringify({ intent: dmgOk.json?.damageIntentId, err: dmgOk.json?.paymentError, dmgPi, returnFromEarnings: dmgOk.json?.returnFromEarnings }));
      // Cure 4 neighbour: earnings-fully-paid ended assignment must not block a new car.
      await db.query(
        "UPDATE driver_car_assignments SET status='ended', damage_amount='40.00', late_charge=NULL, return_from_earnings='40.00', damage_intent_id=NULL, payment_error=NULL WHERE id=$1",
        [aIdCc],
      );
      const minePaid = await d.req("GET", "/api/driver/fleet-car");
      check("myFleetCar hides ended assignment when earnings already paid owed in full",
        minePaid.status === 200 && minePaid.json == null,
        JSON.stringify(minePaid.json));
    }

    section("Driver doorways strip paymentMethodId and damageIntentId (cure 4 blocker 6)");
    await d.req("POST", "/api/driver/fleet-car/cancel").catch(() => {});
    await db.query("UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup strip' WHERE driver_user_id=$1 AND status IN ('requested','assigned','active','ended')", [FIXTURES.driver.id]).catch(() => {});
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);
    stub.state.onlyPmId = "pm_e2e_rent75";
    const askedStrip = await d.req("POST", "/api/driver/fleet-car/request", {
      // 88, not 90: inDays() lands at 10:00 UTC, so "90 days" is past the
      // 90-day ask window whenever the suite runs before 10:00 UTC.
      carId, startsAt: inDays(88), weeks: 1,
      paymentConsent: driverRentPaymentConsent(260, 1, false),
    });
    const stripId = askedStrip.json?.id;
    if (stripId) assignmentIds.push(stripId);
    check("request doorway hides paymentMethodId",
      askedStrip.status === 200 && askedStrip.json?.paymentConsent?.paymentMethodId === undefined
      && askedStrip.json?.damageIntentId === undefined,
      JSON.stringify(askedStrip.json?.paymentConsent));
    const mineStrip = await d.req("GET", "/api/driver/fleet-car");
    check("my car doorway hides paymentMethodId",
      mineStrip.json?.paymentConsent?.paymentMethodId === undefined
      && mineStrip.json?.damageIntentId === undefined,
      JSON.stringify(mineStrip.json?.paymentConsent));
    const earnStrip = await d.req("POST", "/api/driver/fleet-car/rent-from-earnings", { agree: true });
    check("rent-from-earnings doorway hides paymentMethodId",
      earnStrip.status === 200 && earnStrip.json?.paymentConsent?.paymentMethodId === undefined
      && earnStrip.json?.damageIntentId === undefined
      && !!earnStrip.json?.rentFromEarningsAgreedAt,
      JSON.stringify(earnStrip.json?.paymentConsent ?? earnStrip.json));
    const refreshStrip = await d.req("POST", "/api/driver/fleet-car/payment-consent", {
      paymentConsent: driverRentPaymentConsent(260, 1, true),
    });
    check("refresh doorway hides paymentMethodId",
      refreshStrip.status === 200 && refreshStrip.json?.paymentConsent?.paymentMethodId === undefined
      && refreshStrip.json?.damageIntentId === undefined,
      JSON.stringify(refreshStrip.json?.paymentConsent ?? refreshStrip.json));
    const cancelStrip = await d.req("POST", "/api/driver/fleet-car/cancel", {});
    check("cancel doorway hides paymentMethodId",
      cancelStrip.status === 200 && cancelStrip.json?.paymentConsent?.paymentMethodId === undefined
      && cancelStrip.json?.damageIntentId === undefined
      && cancelStrip.json?.status === "cancelled",
      JSON.stringify(cancelStrip.json?.paymentConsent ?? cancelStrip.json));
    const adminStrip = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? []).find((x) => x.id === stripId);
    check("admin retains paymentMethodId after driver doorways stripped",
      adminStrip?.paymentConsent?.paymentMethodId === "pm_e2e_rent75",
      JSON.stringify(adminStrip?.paymentConsent));
    stub.state.onlyPmId = null;
    stub.state.onlyPmId = null;
    await db.query("UPDATE users SET stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);

    section("Chromium UI: gates, consent reset, card-setup return, My rentals confirm-card, admin recovery");
    // Car must be free of driver assignments and preferred card restored for the panel.
    await db.query(
      "UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup before UI' WHERE car_id=$1 AND status IN ('requested','assigned','active','ended')",
      [carId],
    ).catch(() => {});
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);
    stub.state.onlyPmId = null;
    stub.state.dualCards = false;
    stub.state.outageList = false;
    const executablePath = process.env.PW_CHROMIUM_PATH || process.env.CHROME_PATH || "/opt/google/chrome/chrome";
    let browser;
    const openRentForm = async (page, fromLocal, toLocal) => {
      await page.goto(`${srv.base}/rent?from=${encodeURIComponent(fromLocal)}&to=${encodeURIComponent(toLocal)}&car=${encodeURIComponent(carId)}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="rent-page"]', { timeout: 20000 });
      const rentBtn = page.locator(`[data-testid="button-rent-car-${carId}"]`).first();
      if (await rentBtn.count()) await rentBtn.click();
      await page.waitForSelector('[data-testid="rental-saved-card-panel"]', { timeout: 20000 });
    };
    try {
      const chromium = await getChromium();
      check("UI browser engine", true, chromium.kind);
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
      const live = await page.evaluate(async () => {
        for (let i = 0; i < 40; i++) {
          const r = await fetch("/api/auth/user", { credentials: "include" }).catch(() => null);
          if (r && r.status === 200) return i;
          await new Promise((res) => setTimeout(res, 250));
        }
        return -1;
      });
      check("UI session is live for /api/auth/user", live >= 0, `live=${live}`);
      const uiFrom = inDays(45);
      const uiTo = inDays(46);
      const uiFromLocal = new Date(new Date(uiFrom).getTime() - new Date(uiFrom).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      const uiToLocal = new Date(new Date(uiTo).getTime() - new Date(uiTo).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

      await openRentForm(page, uiFromLocal, uiToLocal);
      const gate = await page.locator('[data-testid="rental-saved-card-panel"]').getAttribute("data-gate");
      const masked = await page.locator('[data-testid="text-rental-saved-card"]').innerText().catch(() => "");
      check("UI shows ready gate with masked card", gate === "ready" && /4242/.test(masked), `gate=${gate} masked=${masked}`);
      const consentBox = page.locator('[data-testid="checkbox-rent-payment-consent"]');
      await consentBox.check();
      check("UI consent checkbox can be ticked", await consentBox.isChecked());
      // Cure 4: consent reset in-place when the form's own end date changes (no reload).
      const uiToLocal2 = new Date(new Date(inDays(47)).getTime() - new Date(inDays(47)).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      await page.locator('[data-testid="input-rent-to"]').fill(uiToLocal2);
      await page.waitForTimeout(600);
      const consentAfterDate = page.locator('[data-testid="checkbox-rent-payment-consent"]');
      check("UI consent reset after in-place date/quote change (unticked)", !(await consentAfterDate.isChecked()), `checked=${await consentAfterDate.isChecked()}`);
      // Cure 5 residual: stay on the in-place dates (uiToLocal2 already on the form).
      // Do NOT re-open via openRentForm with dates re-injected — that hid whether
      // the return path kept them.
      const fromBeforeCard = await page.locator('[data-testid="input-rent-from"]').inputValue();
      const toBeforeCard = await page.locator('[data-testid="input-rent-to"]').inputValue();
      check("UI pre-card-setup dates are the in-place changed end date",
        fromBeforeCard === uiFromLocal && toBeforeCard === uiToLocal2,
        `from=${fromBeforeCard} to=${toBeforeCard} expectFrom=${uiFromLocal} expectTo=${uiToLocal2}`);

      // Card-setup return: typed facts + uploaded licence specimen survive via draft.
      await page.locator('[data-testid="input-rent-licence"]').fill("UI75LICENCE");
      await page.locator('[data-testid="input-rent-dob"]').fill("1990-01-15");
      await page.locator('[data-testid="input-rent-licence-issued"]').fill("2015-01-15");
      await page.locator('[data-testid="input-rent-licence-expires"]').fill("2030-01-15");
      // Upload a real 1×1 PNG through the native file input (ObjectUploader).
      // Test-only: write the specimen here — /tmp is not durable across agents,
      // and cure 5 left the path assumed without creating the bytes (WO #11375 cure 6).
      const licencePngPath = "/tmp/wo11375-licence.png";
      writeFileSync(licencePngPath, tinyPng());
      await page.locator('[data-testid="input-file-native"]').setInputFiles(licencePngPath);
      await page.waitForTimeout(1200);
      const uploadLabelBefore = await page.locator('[data-testid="button-rent-upload-licence"]').innerText().catch(() => "");
      check("UI licence specimen uploaded before card-setup",
        /Licence photo added/.test(uploadLabelBefore),
        uploadLabelBefore);
      const draftBefore = await page.evaluate(() => {
        try { return JSON.parse(sessionStorage.getItem("pgride:rent-request-draft") || "null"); } catch { return null; }
      });
      check("UI rent draft stores licenceImageUrl specimen before card-setup",
        !!draftBefore?.licenceImageUrl && /\/api\/objects\/db-upload\//.test(draftBefore.licenceImageUrl),
        JSON.stringify(draftBefore));
      const specimenUrl = draftBefore?.licenceImageUrl || "";

      await page.click('[data-testid="button-rental-change-card"]');
      await page.waitForURL(/card-setup/, { timeout: 15000 });
      check("UI change-card navigates to card-setup with return", /card-setup/.test(page.url()) && /return=/.test(page.url()), page.url());
      // Cure 5 residual: return via the real back link (encoded from/to/car), not a re-goto with dates.
      await page.click('[data-testid="button-back-card-setup"]');
      // SPA wouter Link — wait until location leaves card-setup (not CDP frameNavigated alone).
      {
        const start = Date.now();
        while (Date.now() - start < 20000) {
          const href = await page.evaluate(() => location.href).catch(() => "");
          if (/\/rent/.test(href) && !/card-setup/.test(href)) break;
          await page.waitForTimeout(100);
        }
      }
      const returnHref = await page.evaluate(() => location.href).catch(() => page.url());
      check("UI card-setup back link lands on /rent return path",
        /\/rent/.test(returnHref) && !/card-setup/.test(returnHref) && /from=/.test(returnHref) && /to=/.test(returnHref) && /car=/.test(returnHref),
        returnHref);
      await page.waitForSelector('[data-testid="rent-page"]', { timeout: 20000 });
      await page.waitForSelector('[data-testid="rental-saved-card-panel"], [data-testid="rent-request-form"], [data-testid="input-rent-from"]', { timeout: 20000 });
      // If the form collapsed, open the same car without replacing dates from a fresh openRentForm.
      const rentBtnAfter = page.locator(`[data-testid="button-rent-car-${carId}"]`).first();
      if (await rentBtnAfter.count()) await rentBtnAfter.click();
      await page.waitForSelector('[data-testid="input-rent-licence"]', { timeout: 20000 });

      const fromKept = await page.locator('[data-testid="input-rent-from"]').inputValue();
      const toKept = await page.locator('[data-testid="input-rent-to"]').inputValue();
      check("UI card-setup return keeps rental collect date (not re-injected)",
        fromKept === uiFromLocal,
        `from=${fromKept} expect=${uiFromLocal} href=${returnHref}`);
      check("UI card-setup return keeps rental return date (not re-injected)",
        toKept === uiToLocal2,
        `to=${toKept} expect=${uiToLocal2} href=${returnHref}`);
      const licenceKept = await page.locator('[data-testid="input-rent-licence"]').inputValue();
      const dobKept = await page.locator('[data-testid="input-rent-dob"]').inputValue();
      const issuedKept = await page.locator('[data-testid="input-rent-licence-issued"]').inputValue();
      const expiresKept = await page.locator('[data-testid="input-rent-licence-expires"]').inputValue();
      check("UI card-setup return keeps typed licence draft", licenceKept === "UI75LICENCE", licenceKept);
      check("UI card-setup return keeps typed DOB draft", dobKept === "1990-01-15", dobKept);
      check("UI card-setup return keeps typed licence issued draft", issuedKept === "2015-01-15", issuedKept);
      check("UI card-setup return keeps typed licence expires draft", expiresKept === "2030-01-15", expiresKept);
      const uploadLabel = await page.locator('[data-testid="button-rent-upload-licence"]').innerText().catch(() => "");
      check("UI card-setup return keeps uploaded licence specimen label",
        /Licence photo added/.test(uploadLabel),
        uploadLabel);
      const draftAfter = await page.evaluate(() => {
        try { return JSON.parse(sessionStorage.getItem("pgride:rent-request-draft") || "null"); } catch { return null; }
      });
      check("UI card-setup return keeps licenceImageUrl specimen in draft",
        draftAfter?.licenceImageUrl === specimenUrl && !!specimenUrl,
        JSON.stringify({ before: specimenUrl, after: draftAfter?.licenceImageUrl }));
      check("UI consent not silently pre-ticked after card-setup return",
        !(await page.locator('[data-testid="checkbox-rent-payment-consent"]').isChecked()),
        `checked=${await page.locator('[data-testid="checkbox-rent-payment-consent"]').isChecked()}`);

      // My rentals: confirm-card on a returned failed settlement (reuse idCc if closed; plant a returned failed row).
      const plant = await rentBookWithConsent(r, {
        carId, startsAt: inDays(48), endsAt: inDays(49), licenceNumber: "M123456789", licenceImageUrl: await upload(r),
      });
      const plantId = plant.json?.id;
      if (plantId) {
        await a.req("POST", `/api/admin/rental/bookings/${plantId}/confirm`);
        await a.req("POST", `/api/admin/rental/bookings/${plantId}/collect`, { odometer: 48000, photos: handPhotos });
        stub.state.declinePurpose = "rental_extras";
        await a.req("POST", `/api/admin/rental/bookings/${plantId}/return`, {
          odometer: 48050, photos: handPhotos, damageAmount: 200, damageNote: "TEST UI confirm-card specimen",
        });
        stub.state.declinePurpose = null;
        await db.query(
          "UPDATE rental_bookings SET payment_error=$2 WHERE id=$1",
          [plantId, "Settlement failed: Your saved card changed since you consented. Confirm the rental charge and deposit hold again for the card that will be charged (My rentals → Confirm card), then PG Ride can collect or settle what is still owed."],
        );
      }
      await page.click('[data-testid="button-rent-tab-mine"]');
      await page.waitForSelector('[data-testid="text-no-rentals"], [data-testid^="card-my-rental-"]', { timeout: 15000 });
      const mineVisible = await page.locator('[data-testid="text-no-rentals"], [data-testid^="card-my-rental-"]').count();
      check("UI My rentals tab opens", mineVisible > 0, `count=${mineVisible}`);
      if (plantId) {
        const confirmBtn = page.locator(`[data-testid="button-rental-confirm-card-${plantId}"]`);
        check("UI My rentals Confirm card shown for returned failed settlement", await confirmBtn.count() > 0, `count=${await confirmBtn.count()}`);
        if (await confirmBtn.count()) {
          await confirmBtn.click();
          await page.waitForTimeout(800);
          const after = ((await r.req("GET", "/api/rent/bookings")).json ?? []).find((b) => b.id === plantId);
          check("UI Confirm card clears paymentError on returned booking", !after?.paymentError, JSON.stringify(after?.paymentError));
        }
      }

      // Admin recovery: Retry settlement button present for returned booking.
      await page.evaluate(async ({ email, password }) => {
        await fetch("/api/csrf", { credentials: "include" });
        const t = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        await fetch("/api/auth/logout", { method: "POST", headers: { "X-CSRF-Token": decodeURIComponent(t) }, credentials: "include" }).catch(() => {});
        await fetch("/api/csrf", { credentials: "include" });
        const t2 = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        return (await fetch("/api/auth/email-login", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(t2) },
          body: JSON.stringify({ email, password }),
          credentials: "include",
        })).status;
      }, { email: FIXTURES.admin.email, password: PASSWORD });
      await page.goto(`${srv.base}/admin`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="admin-dashboard"]', { timeout: 20000 });
      // Prefer the visible nav: desktop sidebar (nav-rentals) over the md:hidden mobile strip.
      const desktopNav = page.locator('[data-testid="nav-rentals"]');
      const mobileNav = page.locator('[data-testid="nav-mobile-rentals"]');
      if (await desktopNav.isVisible().catch(() => false)) {
        await desktopNav.click({ timeout: 15000 });
      } else {
        await mobileNav.click({ timeout: 15000 });
      }
      if (plantId) {
        // Do not treat text-no-rental-bookings as ready — it flashes while the
        // bookings query is still loading (bookings ?? [] is empty).
        await page.waitForSelector(`[data-testid="row-rental-${plantId}"]`, { timeout: 25000 });
        await page.waitForSelector(`[data-testid="button-settle-rental-${plantId}"]`, { timeout: 15000 });
        const settleCount = await page.locator(`[data-testid="button-settle-rental-${plantId}"]`).count();
        const rowStatus = await page.locator(`[data-testid="row-rental-${plantId}"]`).innerText().catch(() => "");
        check("UI admin Retry settlement present for returned booking",
          settleCount > 0,
          `settle=${settleCount} row=${rowStatus.slice(0, 120)}`);
        // Cure 4: click Retry settlement and prove money-once recovery (beyond-deposit once).
        stub.state.declinePurpose = null;
        const extrasBeforeAdmin = stub.charged(plantId, "rental_extras").length;
        await page.locator(`[data-testid="button-settle-rental-${plantId}"]`).click();
        await page.waitForTimeout(1200);
        const afterSettle = ((await a.req("GET", "/api/admin/rental/bookings")).json ?? []).find((b) => b.id === plantId);
        const extrasAfterAdmin = stub.charged(plantId, "rental_extras");
        check("UI admin Retry settlement recovers once to closed with exact beyond-deposit charge",
          afterSettle?.status === "closed"
          && afterSettle?.paymentStatus === "settled"
          && extrasAfterAdmin.length === extrasBeforeAdmin + 1
          && extrasAfterAdmin[extrasAfterAdmin.length - 1].pi.amount === 5000,
          JSON.stringify({ status: afterSettle?.status, ps: afterSettle?.paymentStatus, extras: extrasAfterAdmin.map((c) => c.pi.amount), before: extrasBeforeAdmin }));
        // Second click must not charge again (money once).
        const settleStill = await page.locator(`[data-testid="button-settle-rental-${plantId}"]`).count();
        if (settleStill > 0) {
          await page.locator(`[data-testid="button-settle-rental-${plantId}"]`).click();
          await page.waitForTimeout(800);
        }
        check("UI admin Retry settlement money-once: no second extras charge",
          stub.charged(plantId, "rental_extras").length === extrasBeforeAdmin + 1,
          JSON.stringify(stub.charged(plantId, "rental_extras").map((c) => c.pi.amount)));
      }

      // Gate matrix via route mocks (unconfigured / no-card / expired / setup-unavailable-with-valid-card / outage).
      await page.evaluate(async ({ email, password }) => {
        await fetch("/api/csrf", { credentials: "include" });
        const t = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        await fetch("/api/auth/logout", { method: "POST", headers: { "X-CSRF-Token": decodeURIComponent(t) }, credentials: "include" }).catch(() => {});
        await fetch("/api/csrf", { credentials: "include" });
        const t2 = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        return (await fetch("/api/auth/email-login", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(t2) },
          body: JSON.stringify({ email, password }),
          credentials: "include",
        })).status;
      }, { email: FIXTURES.rider.email, password: PASSWORD });

      // Payment config uses staleTime 60s — wipe the SPA between gate mocks so
      // React Query cannot keep a prior enabled/card answer.
      const openGateFresh = async () => {
        await page.goto("about:blank");
        await openRentForm(page, uiFromLocal, uiToLocal);
      };
      const fulfillMethods = async (body, status = 200) => {
        await page.unroute("**/api/payment/methods").catch(() => {});
        await page.route("**/api/payment/methods", (route) => route.fulfill({
          status, contentType: "application/json", body: JSON.stringify(body),
        }));
      };
      const fulfillConfig = async (cfg) => {
        await page.unroute("**/api/payment/config").catch(() => {});
        await page.route("**/api/payment/config", (route) => route.fulfill({
          status: 200, contentType: "application/json",
          body: JSON.stringify({
            topUpEnabled: false, walletEnabled: true, driverMarketplaceEnabled: true,
            equityProgramEnabled: true, commercialEnabled: true, rentalEnabled: true, fleetEnabled: true,
            ...cfg,
          }),
        }));
      };
      const readGate = async () => page.locator('[data-testid="rental-saved-card-panel"]').getAttribute("data-gate");

      await fulfillConfig({ enabled: false, cardOnFileEnabled: false });
      await fulfillMethods({ hasPaymentMethod: false, methods: [], defaultPaymentMethodId: null, chargeablePaymentMethodId: null, chargeableCard: null });
      await openGateFresh();
      check("UI unconfigured gate is payments_unconfigured",
        (await readGate()) === "payments_unconfigured",
        await readGate());

      await fulfillConfig({ enabled: true, cardOnFileEnabled: true });
      await fulfillMethods({ hasPaymentMethod: false, methods: [], defaultPaymentMethodId: null, chargeablePaymentMethodId: null, chargeableCard: null });
      await openGateFresh();
      check("UI no-card gate is no_card",
        (await readGate()) === "no_card",
        await readGate());

      await fulfillMethods({
        hasPaymentMethod: true,
        methods: [{ id: "pm_e2e_expired", brand: "visa", last4: "0000", expMonth: 1, expYear: 2020, isDefault: true }],
        defaultPaymentMethodId: "pm_e2e_expired",
        chargeablePaymentMethodId: "pm_e2e_expired",
        chargeableCard: { id: "pm_e2e_expired", brand: "visa", last4: "0000", expMonth: 1, expYear: 2020, isDefault: true },
      });
      await openGateFresh();
      check("UI expired gate is expired_card",
        (await readGate()) === "expired_card",
        await readGate());

      await fulfillConfig({ enabled: true, cardOnFileEnabled: false });
      await fulfillMethods({
        hasPaymentMethod: true,
        methods: [{ id: "pm_e2e_rent75", brand: "visa", last4: "4242", expMonth: 12, expYear: 2030, isDefault: true }],
        defaultPaymentMethodId: "pm_e2e_rent75",
        chargeablePaymentMethodId: "pm_e2e_rent75",
        chargeableCard: { id: "pm_e2e_rent75", brand: "visa", last4: "4242", expMonth: 12, expYear: 2030, isDefault: true },
      });
      await openGateFresh();
      check("UI setup-unavailable-with-valid-card stays ready",
        (await readGate()) === "ready",
        await readGate());
      check("UI setup-unavailable message shown with valid card",
        await page.locator('[data-testid="text-rental-setup-unavailable"]').count() > 0);

      await page.unroute("**/api/payment/methods").catch(() => {});
      await page.unroute("**/api/payment/config").catch(() => {});
      await fulfillConfig({ enabled: true, cardOnFileEnabled: true });
      await page.route("**/api/payment/methods", (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Payments are temporarily unavailable. Please try again in a few minutes." }),
      }));
      await openGateFresh();
      check("UI outage gate is payments_outage",
        (await readGate()) === "payments_outage",
        await readGate());

      // Cure 4 blocker 3: Chromium fleet draft/weeks/earnings/car walk (Profile).
      await page.unroute("**/api/payment/methods").catch(() => {});
      await page.unroute("**/api/payment/config").catch(() => {});
      await db.query(
        "UPDATE driver_car_assignments SET status='cancelled', cancel_reason='TEST cleanup before fleet UI' WHERE car_id=$1 AND status IN ('requested','assigned','active','ended')",
        [carId],
      ).catch(() => {});
      await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.driver.id]);
      const fleetLoginStatus = await page.evaluate(async ({ email, password }) => {
        await fetch("/api/csrf", { credentials: "include" });
        const t = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        await fetch("/api/auth/logout", { method: "POST", headers: { "X-CSRF-Token": decodeURIComponent(t) }, credentials: "include" }).catch(() => {});
        await fetch("/api/csrf", { credentials: "include" });
        const t2 = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1] ?? "";
        return (await fetch("/api/auth/email-login", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(t2) },
          body: JSON.stringify({ email, password }),
          credentials: "include",
        })).status;
      }, { email: FIXTURES.driver.email, password: PASSWORD });
      check("UI fleet driver login", fleetLoginStatus === 200, `status=${fleetLoginStatus}`);
      const fleetLive = await page.evaluate(async () => {
        for (let i = 0; i < 40; i++) {
          const r = await fetch("/api/auth/user", { credentials: "include" }).catch(() => null);
          if (r && r.status === 200) {
            const u = await r.json().catch(() => null);
            if (u?.isDriver) return i;
          }
          await new Promise((res) => setTimeout(res, 250));
        }
        return -1;
      });
      check("UI fleet driver session live", fleetLive >= 0, `live=${fleetLive}`);
      // Profile is a Home tab at `/`, not a `/profile` route — open it via pendingTab
      // (same door as the every-button audit / FAB "open profile" event).
      await page.evaluate(() => {
        sessionStorage.setItem("pgride:pendingTab", "profile");
        localStorage.setItem("pgride:lastMode", "driver");
      });
      await page.goto(`${srv.base}/`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="tab-profile"], [data-testid="text-user-name"], [data-testid="button-logout"]', { timeout: 30000 });
      if (await page.locator('[data-testid="card-fleet-car-offer"], [data-testid="card-my-fleet-car"]').count() === 0) {
        const tab = page.locator('[data-testid="tab-profile"]');
        if (await tab.count()) await tab.click();
      }
      await page.waitForSelector('[data-testid="card-fleet-car-offer"], [data-testid="card-my-fleet-car"]', { timeout: 25000 });
      check("UI fleet card on Profile", await page.locator('[data-testid="card-fleet-car-offer"], [data-testid="card-my-fleet-car"]').count() > 0);
      const seeCars = page.locator('[data-testid="button-driver-rent-car"]');
      if (await seeCars.count()) {
        // Open the offer form if weeks input is not yet visible.
        if (!(await page.locator('[data-testid="input-fleet-weeks"]').count())) {
          await seeCars.click();
        }
      }
      await page.waitForSelector('[data-testid="input-fleet-weeks"]', { timeout: 20000 });
      check("UI fleet form opens with weeks input", await page.locator('[data-testid="input-fleet-weeks"]').count() > 0);
      await page.locator('[data-testid="input-fleet-weeks"]').fill("2");
      await page.waitForTimeout(500);
      // Weeks change triggers offer refetch — wait for the car row.
      await page.waitForSelector(`[data-testid="row-fleet-offer-${carId}"]`, { timeout: 20000 }).catch(() => {});
      const weeksVal = await page.locator('[data-testid="input-fleet-weeks"]').inputValue();
      check("UI fleet weeks set to 2", weeksVal === "2", weeksVal);
      const earnBox = page.locator('[data-testid="checkbox-fleet-rent-from-earnings"]');
      check("UI fleet earnings checkbox present", await earnBox.count() > 0);
      if (await earnBox.count()) {
        await earnBox.check();
        check("UI fleet earnings checkbox ticked", await earnBox.isChecked());
      }
      const offerRow = page.locator(`[data-testid="row-fleet-offer-${carId}"]`);
      check("UI fleet car offer row present", await offerRow.count() > 0, `carId=${carId}`);
      if (await offerRow.count()) {
        const consentFleet = page.locator(`[data-testid="checkbox-fleet-payment-consent-${carId}"]`);
        await consentFleet.check();
        check("UI fleet per-car consent ticked", await consentFleet.isChecked());
        await page.locator('[data-testid="input-fleet-weeks"]').fill("1");
        await page.waitForTimeout(500);
        check("UI fleet consent reset after weeks change", !(await consentFleet.isChecked()), `checked=${await consentFleet.isChecked()}`);
        await consentFleet.check();
        const askBtn = page.locator(`[data-testid="button-ask-fleet-car-${carId}"]`);
        check("UI fleet Ask enabled after consent", !(await askBtn.isDisabled()), `disabled=${await askBtn.isDisabled()}`);
        // Cure 5 residual: click Ask through to a recorded request + consent (not enabled-only).
        const asksBefore = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? [])
          .filter((x) => x.carId === carId && x.driverUserId === FIXTURES.driver.id && x.status === "requested").length;
        await askBtn.click();
        await page.waitForTimeout(1500);
        await page.waitForSelector('[data-testid="card-my-fleet-car"], [data-testid="card-fleet-car-offer"]', { timeout: 20000 });
        const mineAfterAsk = await d.req("GET", "/api/driver/fleet-car");
        check("UI fleet Ask records requested assignment on my car",
          mineAfterAsk.status === 200
          && mineAfterAsk.json?.status === "requested"
          && mineAfterAsk.json?.car?.id === carId
          && mineAfterAsk.json?.weeks === 1,
          JSON.stringify({ status: mineAfterAsk.json?.status, weeks: mineAfterAsk.json?.weeks, car: mineAfterAsk.json?.car?.id, msg: mineAfterAsk.json?.message }));
        check("UI fleet Ask strips paymentMethodId on driver view",
          mineAfterAsk.json?.paymentConsent?.paymentMethodId === undefined
          && mineAfterAsk.json?.paymentConsent?.cardLast4 === "4242",
          JSON.stringify(mineAfterAsk.json?.paymentConsent));
        const adminAfterAsk = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? [])
          .find((x) => x.id === mineAfterAsk.json?.id);
        check("UI fleet Ask stores consented paymentMethodId for admin",
          adminAfterAsk?.paymentConsent?.paymentMethodId === "pm_e2e_rent75"
          && adminAfterAsk?.paymentConsent?.cardLast4 === "4242"
          && adminAfterAsk?.status === "requested",
          JSON.stringify(adminAfterAsk?.paymentConsent));
        const asksAfter = ((await a.req("GET", "/api/admin/rental/assignments")).json ?? [])
          .filter((x) => x.carId === carId && x.driverUserId === FIXTURES.driver.id && x.status === "requested").length;
        check("UI fleet Ask created exactly one new requested assignment",
          asksAfter === asksBefore + 1,
          `before=${asksBefore} after=${asksAfter}`);
        if (mineAfterAsk.json?.id) assignmentIds.push(mineAfterAsk.json.id);
        // Leave the form clean for later cleanup.
        await d.req("POST", "/api/driver/fleet-car/cancel").catch(() => {});
      }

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
