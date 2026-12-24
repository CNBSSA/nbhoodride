/**
 * Validation probe (WO #11422, zod 3 -> 4).
 *
 * Sends the same valid and invalid requests to every route that validates its
 * body with zod and writes each answer's status and message to a JSON file.
 * Run it on the build before a validation-library change and on the build
 * after, then compare the two files with `--compare a.json b.json`: a route
 * that starts accepting what it refused, refusing what it accepted, or
 * answering 500 where it answered 400 shows up as a difference.
 *
 *   node scripts/e2e/validation-probe.mjs out.json
 *   node scripts/e2e/validation-probe.mjs --compare before.json after.json
 *
 * Needs a built `dist/` and a migrated database, like the journeys.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Session, FIXTURES, PASSWORD, connectDb, seedFixtures, startServer, stopServer, uniqueEmail } from "./harness.mjs";

if (process.argv[2] === "--compare") {
  const a = JSON.parse(readFileSync(process.argv[3], "utf8"));
  const b = JSON.parse(readFileSync(process.argv[4], "utf8"));
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
  let statusDiffs = 0, messageDiffs = 0;
  for (const k of keys) {
    const x = a[k], y = b[k];
    if (!x || !y) { statusDiffs++; console.log(`ONLY IN ONE  ${k}`); continue; }
    if (x.status !== y.status) { statusDiffs++; console.log(`STATUS       ${k}\n   before ${x.status} ${JSON.stringify(x.message)}\n   after  ${y.status} ${JSON.stringify(y.message)}`); }
    else if (x.message !== y.message) { messageDiffs++; console.log(`MESSAGE      ${k}  (${x.status})\n   before ${JSON.stringify(x.message)}\n   after  ${JSON.stringify(y.message)}`); }
  }
  console.log(`\n${keys.length} probes compared: ${statusDiffs} status differences, ${messageDiffs} message differences`);
  process.exit(statusDiffs ? 1 : 0);
}

const out = process.argv[2];
if (!out) { console.error("usage: validation-probe.mjs <out.json> | --compare a.json b.json"); process.exit(2); }

const db = await connectDb();
await seedFixtures(db);
const server = await startServer();
const base = server.base;
const results = {};
const record = (key, r) => { results[key] = { status: r.status, message: typeof r.json?.message === "string" ? r.json.message : r.json?.message === undefined ? null : JSON.stringify(r.json.message) }; };

try {
  const visitor = await new Session(base).csrf();
  const rider = new Session(base); await rider.login(FIXTURES.rider.email);
  const driver = new Session(base); await driver.login(FIXTURES.driver.email);
  const admin = new Session(base); await admin.login(FIXTURES.admin.email);
  const roles = { visitor, rider, driver, admin };

  // ── Sign-up, field by field: the largest schema, and the public door ──
  const goodSignup = () => ({
    email: "probe-fixed@example.com", password: PASSWORD, firstName: "Probe", lastName: "Person", phone: "3015550123",
    termsAccepted: true, privacyAccepted: true,
  });
  const signupCases = {
    "empty body": {},
    "no email": { ...goodSignup(), email: undefined },
    "email not an address": { ...goodSignup(), email: "not-an-email" },
    "email a number": { ...goodSignup(), email: 12345 },
    "no password": { ...goodSignup(), password: undefined },
    "password too short": { ...goodSignup(), password: "Ab1!" },
    "password no digit": { ...goodSignup(), password: "Abcdefghij!" },
    "no first name": { ...goodSignup(), firstName: undefined },
    "first name empty": { ...goodSignup(), firstName: "" },
    "last name too long": { ...goodSignup(), lastName: "x".repeat(80) },
    "no phone": { ...goodSignup(), phone: undefined },
    "phone empty": { ...goodSignup(), phone: "   " },
    "phone a number": { ...goodSignup(), phone: 3015550123 },
    "terms false": { ...goodSignup(), termsAccepted: false },
    "terms missing": { ...goodSignup(), termsAccepted: undefined },
    "privacy a string": { ...goodSignup(), privacyAccepted: "yes" },
  };
  for (const [name, body] of Object.entries(signupCases)) record(`visitor POST /api/auth/signup :: ${name}`, await visitor.req("POST", "/api/auth/signup", body));

  // ── The other sign-in doors (kept few: the auth limiter counts failures) ──
  const authCases = [
    ["POST", "/api/admin/setup-super-admin", { "empty body": {}, "wrong types": { token: 5, password: [] } }],
    ["POST", "/api/auth/email-login", { "empty body": {}, "email not an address": { email: "nope", password: "x" }, "password a number": { email: FIXTURES.rider.email, password: 5 } }],
    ["POST", "/api/auth/forgot-password", { "empty body": {}, "email not an address": { email: "nope" } }],
    ["POST", "/api/auth/forgot-password-sms", { "empty body": {}, "email not an address": { email: "nope" } }],
    ["POST", "/api/auth/reset-password-sms", { "empty body": {}, "wrong types": { email: 1, code: [], newPassword: 2 } }],
    ["POST", "/api/auth/reset-password", { "empty body": {}, "weak password": { token: "abc", newPassword: "short" }, "wrong types": { token: 1, newPassword: 2 } }],
  ];
  for (const [method, path, cases] of authCases) for (const [name, body] of Object.entries(cases)) record(`visitor ${method} ${path} :: ${name}`, await visitor.req(method, path, body));

  // ── Every other validating route, as each role, with the same three bodies ──
  const wrongTypes = {
    email: 123, password: [], firstName: 5, lastName: {}, phone: 7, rating: "five", review: 9, tipAmount: "lots", lat: "north", lng: null,
    reason: 4, amount: "abc", year: "old", make: 1, model: 2, color: 3, licensePlate: 4, photos: "one", text: 12, intent: 5, rideId: 6,
    name: 7, description: 8, status: 9, note: 10, fiscalYear: "x", netProfit: "y", isEv: "maybe", actualFare: "free", category: 3,
  };
  const badValues = {
    email: "not-an-email", password: "short", firstName: "", lastName: "", phone: "", rating: 99, review: "x".repeat(5000), tipAmount: -5,
    lat: 999, lng: -999, reason: "", amount: -1, year: 1800, make: "", model: "", color: "", licensePlate: "", photos: [1, 2], text: "",
    name: "", description: "", status: "no-such-status", note: "", fiscalYear: 1900, netProfit: -1, isEv: 2, actualFare: -3, category: "",
  };
  const routes = [
    ["PATCH", "/api/user/profile"], ["POST", "/api/driver/profile"], ["PUT", "/api/driver/profile"],
    ["POST", "/api/driver/rides/no-such-ride/track-location"], ["POST", "/api/driver/rides/no-such-ride/complete"],
    ["POST", "/api/vehicles"], ["PUT", "/api/vehicles/no-such-vehicle"], ["POST", "/api/rides"],
    ["POST", "/api/rides/no-such-ride/rating"], ["POST", "/api/rides/no-such-ride/confirm-payment"],
    ["POST", "/api/disputes"], ["POST", "/api/lost-found"], ["PATCH", "/api/lost-found/no-such-report"], ["POST", "/api/emergency"],
    ["POST", "/api/admin/create-admin"], ["POST", "/api/admin/users/no-such-user/reject"], ["POST", "/api/admin/circuits"],
    ["PATCH", "/api/admin/circuits/no-such-circuit"], ["PATCH", "/api/admin/lost-found/no-such-report"], ["POST", "/api/admin/profits"],
    ["POST", "/api/mobility/intent"], ["POST", "/api/mobility/guardian-links"], ["POST", "/api/admin/fairness/allocate"],
    ["POST", "/api/driver/rides/no-such-ride/l4/disengagement"], ["PATCH", "/api/driver/vehicle/no-such-vehicle/ev"],
    ["POST", "/api/admin/green-bonus/allocate"],
  ];
  for (const [method, path] of routes) {
    for (const [roleName, session] of Object.entries(roles)) {
      record(`${roleName} ${method} ${path} :: empty body`, await session.req(method, path, {}));
      record(`${roleName} ${method} ${path} :: wrong types`, await session.req(method, path, wrongTypes));
      record(`${roleName} ${method} ${path} :: bad values`, await session.req(method, path, badValues));
    }
  }

  // ── Requests that must still be ACCEPTED ──
  record("visitor POST /api/auth/email-login :: valid", await new Session(base).login(FIXTURES.rider.email));
  record("rider PATCH /api/user/profile :: valid", await rider.req("PATCH", "/api/user/profile", { firstName: "Probe", lastName: "Rider" }));
  record("rider POST /api/mobility/intent :: valid", await rider.req("POST", "/api/mobility/intent", { text: "take me to National Harbor" }));
  record("rider POST /api/lost-found :: description but no ride", await rider.req("POST", "/api/lost-found", { description: "black umbrella left on the back seat", category: "other" }));
  record("admin POST /api/admin/circuits :: valid", await admin.req("POST", "/api/admin/circuits", { name: "Probe Circuit", description: "validation probe" }));
  const fresh = uniqueEmail("probe");
  const signedUp = await visitor.req("POST", "/api/auth/signup", { ...goodSignup(), email: fresh });
  record("visitor POST /api/auth/signup :: valid", signedUp);
  await db.query("DELETE FROM users WHERE email = $1", [fresh]).catch(() => {});
  await db.query("DELETE FROM circuits WHERE name = 'Probe Circuit'").catch(() => {});
} finally {
  stopServer(server);
  await db.end();
}

writeFileSync(out, JSON.stringify(results, null, 1));
const statuses = Object.values(results).reduce((m, r) => { m[r.status] = (m[r.status] || 0) + 1; return m; }, {});
console.log(`${Object.keys(results).length} probes written to ${out}; by status: ${JSON.stringify(statuses)}`);
