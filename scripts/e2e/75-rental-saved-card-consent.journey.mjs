import { createServer } from "node:http";
import { Session, check, section, startServer, stopServer, FIXTURES, tinyPng, rentBookWithConsent, rentalPaymentConsent } from "./harness.mjs";

/**
 * WO #11375 — rental saved Stripe card: visibility gates are UI-tested via
 * shared/rentalPaymentConsent.test.ts; this journey bites the server doors:
 *
 *   - request refuses without consent / with wrong amounts / without a card /
 *     when Stripe is unconfigured;
 *   - consent is recorded on the booking for the exact rental + deposit;
 *   - collection records collectionConsent for those amounts;
 *   - deposit hold is released (cancel) with $0 extras — not a refund;
 *   - partial capture of evidenced extras with remainder released;
 *   - a charged rental cancelled mid-hand-over is refunded (money was captured);
 *   - paymentError surfaces on the renter's My rentals list for recovery;
 *   - idempotent retry does not double-charge.
 *
 * Stripe is a local stub (STRIPE_API_BASE_FOR_TESTS); every specimen is fictitious.
 */

async function stripeStub() {
  const intents = new Map();
  const byKey = new Map();
  const state = { mode: "succeed", declineAfterSucceedsForBooking: null, creates: [], refunds: [], cancels: [], captures: [] };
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
      return send(res, 200, {
        object: "list",
        data: [{
          id: "pm_e2e_rent75", object: "payment_method", type: "card", customer: url.searchParams.get("customer"),
          card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 },
        }],
        has_more: false,
      });
    }
    if (req.method === "GET" && /^\/v1\/customers\//.test(url.pathname)) {
      return send(res, 200, { id: url.pathname.split("/").pop(), object: "customer", invoice_settings: { default_payment_method: "pm_e2e_rent75" } });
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
      state.refunds.push({ payment_intent: body.payment_intent, amount: body.amount });
      return send(res, 200, { id: `re_stub_${++n}`, object: "refund", status: "succeeded", payment_intent: body.payment_intent, amount: Number(body.amount || 0) });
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
  const srv = await startServer({ STRIPE_API_BASE_FOR_TESTS: stub.url, RENTAL_ENABLED: "true" });
  const a = new Session(srv.base); await a.login(FIXTURES.admin.email);
  const r = new Session(srv.base); await r.login(FIXTURES.rider.email);
  const carIds = [];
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
    section("Payments unconfigured refuses the request openly");
    const offPay = await startServer({ RENTAL_ENABLED: "true", STRIPE_SECRET_KEY: "" });
    try {
      const offRider = new Session(offPay.base); await offRider.login(FIXTURES.rider.email);
      const refused = await offRider.req("POST", "/api/rent/bookings", {
        carId: "x", startsAt: inDays(2), endsAt: inDays(3), licenceNumber: "M123456789", licenceImageUrl: "/api/objects/db-upload/x",
        paymentConsent: rentalPaymentConsent({ rentalTotal: 45, deposit: 150, youngRenterFee: 0 }),
      });
      check("unconfigured Stripe refuses the request with 503", refused.status === 503 && /not set up/.test(refused.json?.message ?? ""), JSON.stringify(refused.json));
    } finally { await stopServer(offPay); }

    section("List a fleet car and clear the renter's driving record");
    const handPhotos = await photos(a);
    const made = await a.req("POST", "/api/admin/rental/cars", {
      make: "Honda", model: "Civic", year: new Date().getUTCFullYear() - 1, color: "Blue", licensePlate: "PGR7511",
      dailyPrice: 45, deposit: 150, milesPerDay: 100, extraMileFee: 0.5, lateHourFee: 12,
    });
    const carId = made.json?.id; carIds.push(carId);
    check("fleet car created", made.status === 200, JSON.stringify(made.json?.message));
    await a.req("PATCH", `/api/admin/rental/cars/${carId}`, {
      vin: "2HGFC2F59JH000075", photos: handPhotos, inspectionExpires: inAYear, registrationExpires: inAYear, insuranceExpires: inAYear,
      pickupLocation: { lat: 38.9073, lng: -76.7781, address: "PG Ride lot, Bowie, MD" }, status: "listed",
    });
    await a.req("POST", `/api/admin/rental/renters/${FIXTURES.rider.id}/record`, { result: "cleared" });

    section("No card / wrong consent / recorded consent");
    const from = inDays(3), to = new Date(new Date(from).getTime() + 50 * 3600_000).toISOString();
    await db.query("UPDATE users SET stripe_customer_id=NULL, stripe_payment_method_id=NULL WHERE id=$1", [FIXTURES.rider.id]);
    const noCard = await rentBookWithConsent(r, { carId, startsAt: from, endsAt: to, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    check("no saved card refuses the request", noCard.status === 400 || noCard.status === 409 || /Add a payment card/.test(noCard.json?.message ?? ""), JSON.stringify(noCard.json));
    await db.query("UPDATE users SET stripe_customer_id='cus_e2e_rent75', stripe_payment_method_id='pm_e2e_rent75' WHERE id=$1", [FIXTURES.rider.id]);

    const methods = await r.req("GET", "/api/payment/methods");
    check("payment methods returns the stubbed masked card", methods.status === 200 && methods.json?.methods?.[0]?.last4 === "4242", JSON.stringify(methods.json));

    const q = await r.req("POST", "/api/rent/quote", { carId, startsAt: from, endsAt: to });
    check("quote is $135 + $150 deposit", q.status === 200 && q.json?.quote?.rentalTotal === 135 && q.json?.quote?.deposit === 150, JSON.stringify(q.json?.quote));
    const licence = await upload(r);
    const booked = await rentBookWithConsent(r, { carId, startsAt: from, endsAt: to, licenceNumber: "M123456789", licenceImageUrl: licence });
    check("request records consent for exact amounts", booked.status === 200 && booked.json?.paymentConsent?.rentalTotal === 135 && booked.json?.paymentConsent?.deposit === 150, JSON.stringify(booked.json?.paymentConsent));
    const bookingId = booked.json?.id;
    check("confirm works after consent", (await a.req("POST", `/api/admin/rental/bookings/${bookingId}/confirm`)).status === 200);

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
    check("collectionConsent records the exact amounts", collect.json?.collectionConsent?.rentalTotal === 135 && collect.json?.collectionConsent?.deposit === 150, JSON.stringify(collect.json?.collectionConsent));

    const again = await a.req("POST", `/api/admin/rental/bookings/${bookingId}/collect`, { odometer: 10000, photos: handPhotos });
    check("idempotent second hand-over does not double charge", again.status === 200 && stub.charged(bookingId, "rental_rental").length === 1 && stub.charged(bookingId, "rental_deposit").length === 1, `${again.status} charges ${stub.charged(bookingId, "rental_rental").length}`);

    section("Return with $0 extras: deposit hold released (not refunded)");
    const cleanReturn = await a.req("POST", `/api/admin/rental/bookings/${bookingId}/return`, { odometer: 10200, photos: handPhotos });
    check("clean return closes with full deposit released", cleanReturn.status === 200 && (cleanReturn.json?.status === "closed" || cleanReturn.json?.status === "returned"), JSON.stringify({ s: cleanReturn.json?.status, settle: cleanReturn.json?.settlement }));
    const settled = cleanReturn.json?.status === "closed" ? cleanReturn : await a.req("POST", `/api/admin/rental/bookings/${bookingId}/settle`);
    check("settlement releases the uncaptured hold (cancel), no Stripe refund of the hold", settled.json?.status === "closed" && settled.json?.settlement?.depositReleased === 150 && settled.json?.settlement?.fromDeposit === 0
      && stub.state.cancels.length === 1 && stub.state.cancels[0].amount === 15000
      && stub.state.refunds.length === 0,
    JSON.stringify({ settle: settled.json?.settlement, cancels: stub.state.cancels, refunds: stub.state.refunds }));

    section("Partial capture of evidenced extras; remainder released");
    const from2 = inDays(10), to2 = inDays(12);
    const licence2 = await upload(r);
    const b2 = await rentBookWithConsent(r, { carId, startsAt: from2, endsAt: to2, licenceNumber: "M123456789", licenceImageUrl: licence2 });
    check("second rental requested", b2.status === 200, JSON.stringify(b2.json?.message));
    const id2 = b2.json?.id;
    await a.req("POST", `/api/admin/rental/bookings/${id2}/confirm`);
    const beforeCreates = stub.state.creates.length;
    await a.req("POST", `/api/admin/rental/bookings/${id2}/collect`, { odometer: 20000, photos: handPhotos });
    check("second collection charged once", stub.state.creates.length === beforeCreates + 2);
    // 3 days late hours + extra miles + damage → fromDeposit partial, beyond possible
    const back2 = await a.req("POST", `/api/admin/rental/bookings/${id2}/return`, {
      odometer: 20400, photos: handPhotos, damageAmount: 80, damageNote: "TEST scratch on bumper — specimen only",
    });
    const s2 = back2.json?.settlement;
    check("return prices evidenced extras to the cent", back2.status === 200 && s2 && s2.extrasTotal > 0 && s2.fromDeposit === Math.min(s2.extrasTotal, 150), JSON.stringify(s2));
    const closed2 = back2.json?.status === "closed" ? back2 : await a.req("POST", `/api/admin/rental/bookings/${id2}/settle`);
    const cap = stub.state.captures.find((c) => stub.charged(id2, "rental_deposit").some((d) => d.pi.id === c.id));
    check("deposit partially captured for extras; not called a refund", closed2.json?.status === "closed" && cap && cap.amount === Math.round(Number(closed2.json.settlement.fromDeposit) * 100),
      JSON.stringify({ settle: closed2.json?.settlement, captures: stub.state.captures, refunds: stub.state.refunds }));

    section("Charged rental then deposit-hold decline: cancel refunds the charge");
    const from3 = inDays(20), to3 = inDays(21);
    const b3 = await rentBookWithConsent(r, { carId, startsAt: from3, endsAt: to3, licenceNumber: "M123456789", licenceImageUrl: await upload(r) });
    const id3 = b3.json?.id;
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
    const cancelled = await r.req("POST", `/api/rent/bookings/${id3}/cancel`, { reason: "TEST specimen — card declined on deposit" });
    check("cancel after partial collection money refunds the captured rental charge", cancelled.status === 200 && (cancelled.json?.paymentStatus === "refunded" || cancelled.json?.status === "cancelled"),
      JSON.stringify({ st: cancelled.json?.status, ps: cancelled.json?.paymentStatus, refunds: stub.state.refunds.slice(refundsBefore) }));
    check("refund applies only to the captured rental charge (not mislabeled as hold release)", stub.state.refunds.length === refundsBefore + 1
      && stub.state.refunds[stub.state.refunds.length - 1].payment_intent === stub.charged(id3, "rental_rental")[0]?.pi.id,
      JSON.stringify(stub.state.refunds.slice(refundsBefore)));

    check("first booking's deposit hold was released via cancel, never refunded",
      stub.state.refunds.every((rf) => rf.payment_intent !== stub.charged(bookingId, "rental_deposit")[0]?.pi.id),
      JSON.stringify({ refunds: stub.state.refunds, firstDeposit: stub.charged(bookingId, "rental_deposit")[0]?.pi.id }));
  } finally {
    await stopServer(srv);
    await stub.close();
    for (const id of carIds) {
      await db.query("DELETE FROM rental_bookings WHERE car_id=$1", [id]).catch(() => {});
      await db.query("DELETE FROM rental_cars WHERE id=$1", [id]).catch(() => {});
    }
  }
}
