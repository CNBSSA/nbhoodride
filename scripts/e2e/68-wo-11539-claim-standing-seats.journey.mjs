import WebSocket from "ws";
import bcrypt from "bcrypt";
import { Session, check, section, deleteRides, FIXTURES, PICKUP, DEST, PASSWORD } from "./harness.mjs";

/**
 * Work #11539 — a driver's claim of a group reaches only the seats still
 * standing. A rider who cancelled their seat kept the group id and had no
 * driver, so the claim gave their cancelled ride the driver and told them
 * "a driver claimed your ride". The same pattern sat in the circuit run.
 *
 * By name: a cancelled seat (no driver, no notice), a completed ride (no
 * driver, no notice), a standing seat (driver and notice exactly as today).
 */
function openSocket(base, session, userId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws", { headers: { Cookie: session.cookieHeader(), "X-Forwarded-Proto": "https" } });
    const got = [];
    ws.on("message", (d) => { try { got.push(JSON.parse(String(d))); } catch {} });
    const timer = setTimeout(() => reject(new Error("socket did not open")), 5000);
    ws.on("open", () => { ws.send(JSON.stringify({ type: "join", userId })); clearTimeout(timer); setTimeout(() => resolve({ ws, got }), 300); });
    ws.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run({ base, db }) {
  const organizer = new Session(base); await organizer.login(FIXTURES.rider.email);
  const driver = new Session(base); await driver.login(FIXTURES.driver.email);
  const hash = await bcrypt.hash(PASSWORD, 10);
  const stamp = Date.now();
  const people = [];
  for (const [i, name] of ["Cancelled", "Completed", "RunStanding", "RunCancelled", "RunCompleted"].entries()) {
    const id = `e2e-68-${stamp}-${i}`;
    await db.query(
      `INSERT INTO users (id,email,password,first_name,last_name,is_approved,phone,registration_completed_at,stripe_customer_id,stripe_payment_method_id)
       VALUES ($1,$2,$3,$4,'Seat',true,$5,NOW(),'cus_e2e','pm_e2e')`,
      [id, `${id}@example.com`, hash, name, `+1240556${String(1000 + i + (stamp % 8000)).slice(-4)}`]);
    const s = new Session(base); await s.login(`${id}@example.com`);
    people.push({ id, name, s });
  }
  const [canc, comp, runStand, runCanc, runComp] = people;
  const sockets = [];
  const listen = async (session, id) => { const sock = await openSocket(base, session, id); sockets.push(sock.ws); return sock.got; };
  const claimedFor = (got, rideId) => got.filter((m) => m.type === "scheduled_ride_claimed" && m.rideId === rideId);
  const notices = (userId, type) => db.query("SELECT 1 FROM in_app_notifications WHERE user_id=$1 AND type=$2", [userId, type]).then((r) => r.rowCount).catch(() => -1);
  const departAt = new Date(Date.now() + 5 * 3600e3).toISOString();
  const joinerPickup = { lat: 38.905, lng: -76.78, address: "Bowie Town Center, MD" };
  let groupId = null, emptyGroupId = null, circuitId = null, runGroupId = null;

  try {
    section("A coworker group: one seat stands, one cancelled, one finished");
    const created = await organizer.req("POST", "/api/rides/create-shared-schedule", { pickupLocation: PICKUP, destinationLocation: DEST, estimatedFare: 20, scheduledAt: departAt });
    groupId = created.json?.group?.id ?? null;
    const code = created.json?.scheduleCode;
    const j1 = await canc.s.req("POST", "/api/rides/join-schedule", { scheduleCode: code, pickupLocation: joinerPickup, destinationLocation: DEST });
    const j2 = await comp.s.req("POST", "/api/rides/join-schedule", { scheduleCode: code, pickupLocation: joinerPickup, destinationLocation: DEST });
    check("the group has three seats", created.status === 200 && j1.status === 200 && j2.status === 200, `${created.status} ${j1.status} ${j2.status}`);
    const standingId = created.json?.id, cancelledId = j1.json?.id, completedId = j2.json?.id;
    const left = await canc.s.req("POST", `/api/rides/${cancelledId}/cancel`, { reason: "Not going in today" });
    const { rows: [cRow] } = await db.query("SELECT status, driver_id, group_id FROM rides WHERE id=$1", [cancelledId]);
    check("one rider cancels their seat through the app; the cancelled ride keeps the group and has no driver", left.status === 200 && /^cancelled/.test(cRow.status) && cRow.driver_id === null && cRow.group_id === groupId, `${left.status} ${JSON.stringify(cRow)}`);
    // A finished ride with no driver cannot arise through the app; it is set here to stand for any ride that is no longer waiting.
    await db.query("UPDATE rides SET status='completed' WHERE id=$1", [completedId]);

    const gotStanding = await listen(organizer, FIXTURES.rider.id);
    const gotCancelled = await listen(canc.s, canc.id);
    const gotCompleted = await listen(comp.s, comp.id);
    const claim = await driver.req("POST", `/api/driver/rides/${standingId}/claim`);
    await wait(500);
    check("the driver claims the group", claim.status === 200 && claim.json?.id === standingId, `${claim.status} ${claim.json?.message ?? claim.json?.id}`);
    const { rows } = await db.query("SELECT id, status, driver_id FROM rides WHERE group_id=$1", [groupId]);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    check("a standing seat: the driver is assigned and the rider is told, exactly as today", byId[standingId]?.driver_id === FIXTURES.driver.id && byId[standingId]?.status === "pending" && claimedFor(gotStanding, standingId).length === 1 && !!claimedFor(gotStanding, standingId)[0]?.driverName, JSON.stringify({ row: byId[standingId], notices: claimedFor(gotStanding, standingId).length }));
    check("a cancelled seat: no driver is assigned", byId[cancelledId]?.driver_id === null, JSON.stringify(byId[cancelledId]));
    check("a cancelled seat: the rider is not told a driver claimed their ride", gotCancelled.filter((m) => m.type === "scheduled_ride_claimed").length === 0, JSON.stringify(gotCancelled.filter((m) => m.type === "scheduled_ride_claimed")));
    check("a completed ride: no driver is assigned and no notice is sent", byId[completedId]?.driver_id === null && gotCompleted.filter((m) => m.type === "scheduled_ride_claimed").length === 0, JSON.stringify({ row: byId[completedId], notices: gotCompleted.filter((m) => m.type === "scheduled_ride_claimed").length }));
    const { rows: [g] } = await db.query("SELECT driver_id FROM ride_groups WHERE id=$1", [groupId]);
    check("the group itself is the driver's, as before", g?.driver_id === FIXTURES.driver.id, JSON.stringify(g));

    section("A group with no seat left standing is not claimed at all");
    const solo = await canc.s.req("POST", "/api/rides/create-shared-schedule", { pickupLocation: PICKUP, destinationLocation: DEST, estimatedFare: 20, scheduledAt: departAt });
    emptyGroupId = solo.json?.group?.id ?? null;
    await db.query("UPDATE rides SET status='cancelled' WHERE id=$1", [solo.json?.id]);
    const none = await driver.req("POST", `/api/driver/rides/${solo.json?.id}/claim`);
    const { rows: [eg] } = await db.query("SELECT driver_id FROM ride_groups WHERE id=$1", [emptyGroupId]);
    const { rows: [er] } = await db.query("SELECT driver_id FROM rides WHERE id=$1", [solo.json?.id]);
    check("claiming a group whose only seat was cancelled is refused, and neither the group nor the ride is given the driver", solo.status === 200 && none.status === 409 && /no longer available/.test(none.json?.message ?? "") && eg?.driver_id === null && er?.driver_id === null, `${none.status} ${none.json?.message} group=${eg?.driver_id} ride=${er?.driver_id}`);

    section("A circuit run: the same three seats");
    const { rows: [circuit] } = await db.query(
      `INSERT INTO circuits (name, pickup, destination, day_of_week, departure_hour, fare_per_seat, created_by)
       VALUES ($1, $2, $3, 1, 8, '6.00', $4) RETURNING id`, [`E2E 68 ${stamp}`, JSON.stringify(PICKUP), JSON.stringify(DEST), FIXTURES.admin.id]);
    circuitId = circuit.id;
    const { rows: [rg] } = await db.query(
      `INSERT INTO ride_groups (organizer_id, group_type, shared_destination, max_slots, filled_slots, status, scheduled_at, circuit_id)
       VALUES ($1, 'circuit', $2, 3, 3, 'active', $3, $4) RETURNING id`, [runStand.id, JSON.stringify(DEST), departAt, circuitId]);
    runGroupId = rg.id;
    const seat = async (riderId, status) => (await db.query(
      `INSERT INTO rides (rider_id, status, pickup_location, destination_location, estimated_fare, payment_method, ride_type, group_id, scheduled_at)
       VALUES ($1, $2, $3, $4, 6, 'card', 'circuit', $5, $6) RETURNING id`, [riderId, status, JSON.stringify(PICKUP), JSON.stringify(DEST), runGroupId, departAt])).rows[0].id;
    const rStanding = await seat(runStand.id, "pending"), rCancelled = await seat(runCanc.id, "cancelled"), rCompleted = await seat(runComp.id, "completed");
    const gotRunStanding = await listen(runStand.s, runStand.id);
    const gotRunCancelled = await listen(runCanc.s, runCanc.id);
    const gotRunCompleted = await listen(runComp.s, runComp.id);
    const runClaim = await driver.req("POST", `/api/driver/circuit-runs/${runGroupId}/claim`);
    await wait(500);
    check("the driver claims the run", runClaim.status === 200 && runClaim.json?.ok === true, `${runClaim.status} ${JSON.stringify(runClaim.json)}`);
    const { rows: runRows } = await db.query("SELECT id, driver_id FROM rides WHERE group_id=$1", [runGroupId]);
    const run = Object.fromEntries(runRows.map((r) => [r.id, r.driver_id]));
    check("a standing seat on the run: the driver is assigned and the rider is told, in the app and on the socket", run[rStanding] === FIXTURES.driver.id && claimedFor(gotRunStanding, rStanding).length === 1 && (await notices(runStand.id, "circuit_run_claimed")) === 1, JSON.stringify({ driver: run[rStanding], socket: claimedFor(gotRunStanding, rStanding).length, inApp: await notices(runStand.id, "circuit_run_claimed") }));
    check("a cancelled seat on the run: no driver, no notice", run[rCancelled] === null && gotRunCancelled.filter((m) => m.type === "scheduled_ride_claimed").length === 0 && (await notices(runCanc.id, "circuit_run_claimed")) === 0, JSON.stringify({ driver: run[rCancelled], socket: gotRunCancelled.length }));
    check("a completed ride on the run: no driver, no notice", run[rCompleted] === null && gotRunCompleted.filter((m) => m.type === "scheduled_ride_claimed").length === 0 && (await notices(runComp.id, "circuit_run_claimed")) === 0, JSON.stringify({ driver: run[rCompleted], socket: gotRunCompleted.filter((m) => m.type === "scheduled_ride_claimed").length, inApp: await notices(runComp.id, "circuit_run_claimed") }));
    check("the driver is told how many seats they are driving: one", runClaim.json?.seats === 1, `seats=${runClaim.json?.seats}`);
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch {} }
    const ids = people.map((p) => p.id);
    const { rows: rideRows } = await db.query("SELECT id FROM rides WHERE group_id = ANY($1::varchar[])", [[groupId, emptyGroupId, runGroupId].filter(Boolean)]).catch(() => ({ rows: [] }));
    await deleteRides(db, rideRows.map((r) => r.id)).catch(() => {});
    await db.query("DELETE FROM ride_groups WHERE id = ANY($1::varchar[])", [[groupId, emptyGroupId, runGroupId].filter(Boolean)]).catch(() => {});
    if (circuitId) await db.query("DELETE FROM circuits WHERE id=$1", [circuitId]).catch(() => {});
    await db.query("DELETE FROM in_app_notifications WHERE user_id = ANY($1::varchar[])", [ids]).catch(() => {});
  }
}
