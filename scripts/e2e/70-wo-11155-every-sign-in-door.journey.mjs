import { createHash } from "crypto";
import { Session, check, section, startServer, stopServer, deleteRides, deleteOrgs, FIXTURES, PASSWORD, PICKUP, DEST } from "./harness.mjs";

const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const sha256 = (raw) => createHash("sha256").update(raw, "utf8").digest("hex");

/**
 * Work #11155 — the other doors. The fix for the setup page moved the
 * request each sign-in page makes into one shared file
 * (client/src/lib/pageCsrfRequests.ts), so every one of those pages is
 * walked here in a real browser: rider sign-in, business sign-in, sign-up,
 * forgot password, reset by link, sign-out, joining an organization from an
 * invitation, and a parcel recipient's approval.
 *
 * For each door: the page's own request carries the CSRF token, the token
 * is the one in the browser's cookie, and the server answers the request on
 * its merits (never "CSRF token missing or invalid"). And the door stays
 * shut to a request without the token. Fictitious people only; the email
 * server is a closed port, so nothing is sent.
 *
 * What this does and does not prove. It proves each door works by use after
 * the move. It does not tell the shared file's own header apart from the
 * app-wide one: the React app wraps fetch at boot (client/src/lib/csrf.ts)
 * and adds the token to every write, so a page whose helper forgot the
 * header would still pass here, and would still work for a rider. (Tried:
 * the header was taken out of the reset helper and all 23 checks passed.)
 * The setup page was the one door outside that wrapper, being plain HTML
 * from the server, which is why it alone was broken; journey 67 covers it.
 */
export async function run({ db }) {
  // Cookies must stick over plain http for a browser to stay signed in.
  const srv = await startServer({ E2E_INSECURE_COOKIES: "1" });
  const base = srv.base;
  const stamp = Date.now();
  const userId = `e2e-70-${stamp}`, email = `${userId}@example.com`;
  const newEmail = `e2e-70-new-${stamp}@example.com`, inviteEmail = `e2e-70-clerk-${stamp}@example.com`;
  const RAW = `e2e70resettoken${stamp}`;
  const NEW_PASSWORD = "Newpassw0rd!70";
  const rideIds = [], orgIds = [];
  let chromium = null;
  try { ({ chromium } = await import("playwright")); } catch { /* no browser here */ }
  if (!chromium) { check("a browser is available to walk the doors", false, "playwright is not installed here"); await stopServer(srv); return; }
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--no-proxy-server"] });
  try {
    await db.query(
      `INSERT INTO users (id, email, password, first_name, last_name, is_approved, phone, registration_completed_at)
       SELECT $1, $2, password, 'Dora', 'Doors', true, $3, NOW() FROM users WHERE id=$4`, [userId, email, `+1240557${String(1000 + (stamp % 9000)).slice(-4)}`, FIXTURES.rider.id]);

    // Things the doors need that are made through the API, as the desk would.
    const admin = new Session(base); await admin.login(FIXTURES.admin.email);
    const owner = new Session(base); await owner.login(FIXTURES.rider.email);
    const invite = await owner.req("POST", `/api/org/${FIXTURES.org.id}/members`, { email: inviteEmail, role: "requester" });
    const shop = await admin.req("POST", "/api/admin/organizations", { name: "TEST Door Kitchen", category: "food", contactPhone: "3015559170" });
    if (shop.json?.id) orgIds.push(shop.json.id);
    await admin.req("POST", `/api/admin/organizations/${shop.json?.id}/members`, { email: FIXTURES.rider.email, role: "owner" });
    const held = await owner.req("POST", `/api/org/${shop.json?.id}/deliveries`, {
      parcelSize: "small", pickupContact: { name: "Counter", phone: "3015559170" }, dropContact: { name: "Tunde", phone: "3015550170" },
      readyAt: new Date(Date.now() + 90 * 60_000).toISOString(), windowHours: 2, pickup: PICKUP, destination: DEST, handover: "person", askRecipient: true,
    });
    if (held.json?.ride?.id) rideIds.push(held.json.ride.id);
    const joinPath = "/org/join/" + String(invite.json?.link ?? "").split("/org/join/")[1];
    const approvePath = "/approve/" + String(held.json?.recipientApproval?.link ?? "").split("/approve/")[1];
    check("an invitation link and an approval link are ready for their doors", invite.status === 202 && joinPath.length > 20 && held.status === 201 && approvePath.length > 20, `${invite.status} ${held.status} ${held.json?.message ?? ""}`);

    // One visitor's browser, phone size. Every write the pages make is recorded.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const writes = [];
    // The cookie is read when the request leaves, because signing out clears it.
    const cookieAt = new Map();
    page.on("request", async (q) => {
      if (q.method() === "GET") return;
      cookieAt.set(q, decodeURIComponent((await context.cookies(base)).find((c) => c.name === "csrf_token")?.value ?? ""));
    });
    page.on("response", async (r) => {
      const q = r.request();
      if (q.method() === "GET" || !new URL(r.url()).pathname.startsWith("/api/")) return;
      const entry = { path: new URL(r.url()).pathname, method: q.method(), status: r.status(), sent: q.headers()["x-csrf-token"] ?? "", cookie: "", message: "" };
      writes.push(entry);
      // The page may leave before the body can be read (sign-out does).
      entry.message = await Promise.race([r.json().then((j) => j?.message ?? "", () => ""), new Promise((res) => setTimeout(() => res(""), 2000))]);
      entry.cookie = cookieAt.get(q) ?? "";
    });
    /** Do something on the page and return the page's own write to `path`. */
    const door = async (path, act) => {
      const from = writes.length;
      const waiting = page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() !== "GET", { timeout: 20_000 });
      await act();
      await waiting;
      await page.waitForTimeout(2300);
      return writes.slice(from).find((w) => w.path === path);
    };
    const carriesToken = (w) => !!w && w.sent.length >= 16 && w.sent === w.cookie && !/CSRF/i.test(w.message);
    const said = (w) => (w ? `${w.status} ${w.message} token=${w.sent ? (w.sent === w.cookie ? "matches cookie" : "DIFFERS from cookie") : "NOT SENT"}` : "the page made no such request");
    const goto = (path) => page.goto(base + path, { waitUntil: "domcontentloaded" });

    section("Sign up");
    await goto("/signup");
    await page.fill('[data-testid="input-firstname"]', "Nia");
    await page.fill('[data-testid="input-lastname"]', "Newcomer");
    await page.fill('[data-testid="input-email"]', newEmail);
    await page.fill('[data-testid="input-phone"]', `240558${String(1000 + (stamp % 9000)).slice(-4)}`);
    await page.fill('[data-testid="input-password"]', "Str0ng!Pass170");
    await page.fill('[data-testid="input-confirm-password"]', "Str0ng!Pass170");
    await page.click('[data-testid="checkbox-terms"]');
    await page.click('[data-testid="checkbox-privacy"]');
    const signup = await door("/api/auth/signup", () => page.click('[data-testid="button-signup"]'));
    check("the sign-up page sends the token and the account is created", carriesToken(signup) && signup.status < 300 && (await db.query("SELECT 1 FROM users WHERE email=$1", [newEmail])).rowCount === 1, said(signup));

    section("Rider sign-in, then sign-out from Profile");
    await goto("/login");
    await page.fill('[data-testid="input-email"]', email);
    await page.fill('[data-testid="input-password"]', "not-the-password");
    const wrong = await door("/api/auth/email-login", () => page.click('[data-testid="button-login"]'));
    check("a wrong password is answered as a wrong password, with the token sent", carriesToken(wrong) && wrong.status === 401, said(wrong));
    await page.fill('[data-testid="input-password"]', PASSWORD);
    const login = await door("/api/auth/email-login", () => page.click('[data-testid="button-login"]'));
    check("the rider sign-in page sends the token and signs the rider in", carriesToken(login) && login.status === 200, said(login));
    await goto("/");
    const me = await page.evaluate(() => fetch("/api/auth/user", { credentials: "include" }).then((r) => r.status));
    check("the browser is signed in afterwards", me === 200, String(me));
    // A first-time rider is greeted by a welcome sheet and the notification
    // prompt; both are put away the way a rider would, then Profile is opened.
    const putAway = async () => {
      for (const sel of ['[data-testid="welcome-dismiss"]', '[data-testid="button-dismiss-push"]']) {
        const el = page.locator(sel).first();
        if (await el.isVisible().catch(() => false)) await el.click().catch(() => {});
      }
    };
    await page.waitForSelector('[data-testid^="tab-"]', { timeout: 15_000 });
    await page.waitForTimeout(800);
    await putAway();
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="tab-"]')].map((e) => e.getAttribute("data-testid")));
    await page.click('[data-testid="tab-profile"]', { timeout: 8_000 }).catch((e) => { throw new Error(`could not open Profile; tabs on screen: ${tabs.join(", ")}; ${String(e.message).split("\n").slice(0, 6).join(" | ")}`); });
    await page.waitForSelector('[data-testid="button-logout"]', { timeout: 15_000 });
    await putAway();
    const logout = await door("/api/auth/logout", () => page.click('[data-testid="button-logout"]'));
    check("Sign out on Profile sends the token and ends the session", carriesToken(logout) && logout.status === 200, said(logout));
    await page.waitForLoadState("domcontentloaded");
    const after = await page.evaluate(() => fetch("/api/auth/user", { credentials: "include" }).then((r) => r.status));
    check("the browser is signed out afterwards", after === 401, String(after));

    section("Business sign-in");
    await goto("/org/login");
    await page.fill('[data-testid="input-business-email"]', email);
    await page.fill('[data-testid="input-business-password"]', PASSWORD);
    const biz = await door("/api/auth/email-login", () => page.click('[data-testid="button-business-login"]'));
    check("the business sign-in page sends the token and signs in", carriesToken(biz) && biz.status === 200, said(biz));
    await context.clearCookies();

    section("Forgot password, then reset from the emailed link");
    await goto("/forgot-password");
    if (await page.locator('[data-testid="btn-method-email"]').count()) await page.click('[data-testid="btn-method-email"]');
    await page.fill('[data-testid="input-email"]', email);
    const forgot = await door("/api/auth/forgot-password", () => page.click('[data-testid="button-submit"]'));
    check("the forgot-password page sends the token and is answered", carriesToken(forgot) && forgot.status === 200, said(forgot));
    await db.query("UPDATE users SET password_reset_token=$2, password_reset_expiry = NOW() + interval '60 minutes' WHERE id=$1", [userId, sha256(RAW)]);
    await goto(`/reset-password?token=${RAW}`);
    await page.fill('[data-testid="input-new-password"]', NEW_PASSWORD);
    await page.fill('[data-testid="input-confirm-password"]', NEW_PASSWORD);
    const reset = await door("/api/auth/reset-password", () => page.click('[data-testid="button-submit"]'));
    check("the reset page sends the token and the password is changed", carriesToken(reset) && reset.status === 200, said(reset));
    check("the new password signs in and the old one does not", (await new Session(base).login(email, NEW_PASSWORD)).status === 200 && (await new Session(base).login(email, PASSWORD)).status === 401);

    section("Joining an organization from an invitation");
    await context.clearCookies();
    await goto(joinPath);
    await page.waitForSelector('[data-testid="input-join-first-name"]', { timeout: 15_000 });
    await page.fill('[data-testid="input-join-first-name"]', "Cleo");
    await page.fill('[data-testid="input-join-last-name"]', "Clerk");
    await page.fill('[data-testid="input-join-phone"]', `240559${String(1000 + (stamp % 9000)).slice(-4)}`);
    await page.fill('[data-testid="input-join-password"]', "Str0ng!Pass270");
    await page.click('[data-testid="checkbox-join-terms"]');
    const acceptPath = `/api/org/invitations/${joinPath.split("/org/join/")[1]}/accept`;
    const join = await door(acceptPath, () => page.click('[data-testid="button-join-organization"]'));
    const { rows: member } = await db.query("SELECT m.role FROM organization_members m JOIN users u ON u.id = m.user_id WHERE u.email=$1 AND m.organization_id=$2", [inviteEmail, FIXTURES.org.id]);
    check("the join page sends the token and the invitee becomes a member", carriesToken(join) && join.status < 300 && member.length === 1, `${said(join)} members=${member.length}`);

    section("A parcel recipient's approval");
    await context.clearCookies();
    await goto(approvePath);
    await page.waitForSelector('[data-testid="button-approve-yes"]', { timeout: 15_000 });
    const approve = await door(`/api/approve/${approvePath.split("/approve/")[1]}/approve`, () => page.click('[data-testid="button-approve-yes"]'));
    const { rows: [job] } = await db.query("SELECT recipient_approval FROM commercial_jobs WHERE ride_id=$1", [held.json?.ride?.id]);
    check("the approval page sends the token and the parcel is approved", carriesToken(approve) && approve.status === 200 && job?.recipient_approval === "approved", `${said(approve)} job=${job?.recipient_approval}`);

    section("Across every door");
    const refused = writes.filter((w) => /CSRF/i.test(w.message));
    const bare = writes.filter((w) => !w.sent);
    check("every write a page made carried the token", writes.length >= 9 && bare.length === 0, `${writes.length} writes; without a token: ${JSON.stringify(bare.map((w) => `${w.method} ${w.path}`))}`);
    check("none was refused for its CSRF token", refused.length === 0, JSON.stringify(refused.map((w) => `${w.method} ${w.path} ${w.status}`)));

    section("The doors stay shut to a request without the token");
    for (const [path, body] of [
      ["/api/auth/email-login", { email, password: NEW_PASSWORD }],
      ["/api/auth/signup", { email: `e2e-70-no-${stamp}@example.com`, password: "Str0ng!Pass170", firstName: "No", lastName: "Token", phone: "2405550000", termsAccepted: true, privacyAccepted: true }],
      ["/api/auth/forgot-password", { email }],
      ["/api/auth/reset-password", { token: RAW, newPassword: "An0ther!Pass370" }],
      ["/api/auth/logout", {}],
      [acceptPath, { firstName: "No", lastName: "Token", phone: "2405550001", password: "Str0ng!Pass170", termsAccepted: true }],
      [`/api/approve/${approvePath.split("/approve/")[1]}/decline`, {}],
    ]) {
      const r = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      check(`no token, ${path.replace(/[0-9a-f]{24,}/, "…")}: refused`, r.status === 403 && /CSRF/i.test(j.message ?? ""), `${r.status} ${j.message ?? ""}`);
    }
    check("and none of those created an account", (await db.query("SELECT 1 FROM users WHERE email=$1", [`e2e-70-no-${stamp}@example.com`])).rowCount === 0);
    await context.close();
  } finally {
    await browser.close();
    await stopServer(srv);
    await deleteRides(db, rideIds).catch(() => {});
    await deleteOrgs(db, orgIds).catch(() => {});
    await db.query("DELETE FROM organization_invitations WHERE email=$1", [inviteEmail]).catch(() => {});
    await db.query("DELETE FROM organization_members WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1::varchar[]))", [[inviteEmail, newEmail, email]]).catch(() => {});
    await db.query("DELETE FROM driver_profiles WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1::varchar[]))", [[inviteEmail, newEmail, email]]).catch(() => {});
    await db.query("DELETE FROM users WHERE email = ANY($1::varchar[])", [[inviteEmail, newEmail, email]]).catch(() => {});
  }
}
