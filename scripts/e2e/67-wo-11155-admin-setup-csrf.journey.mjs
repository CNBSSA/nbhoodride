import { Session, check, section, startServer, stopServer } from "./harness.mjs";

const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

/**
 * Work #11155 — the Super Admin Setup page (/admin/setup) can be submitted.
 *
 * Every submission from the page used to fail "CSRF token missing or
 * invalid": the page's own script posted without the token the server asks
 * of every state-changing request. This opens the real page in a browser
 * and submits it, on a server of its own with a fictitious setup token and
 * a fictitious super-admin email. The door stays as closed as it was: no
 * token header is still refused, and so is a wrong setup token.
 */
export async function run({ db }) {
  const SETUP_TOKEN = "e2e-setup-token-11155";
  const email = `e2e-wo11155-${Date.now()}@example.com`;
  const srv = await startServer({ SUPER_ADMIN_SETUP_TOKEN: SETUP_TOKEN, SUPER_ADMIN_EMAIL: email });
  const base = srv.base;
  const superAdmin = async () => (await db.query("SELECT is_super_admin, is_admin FROM users WHERE email=$1", [email])).rows[0];
  try {
    section("The door is as closed as it was");
    const bare = await fetch(`${base}/api/admin/setup-super-admin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: SETUP_TOKEN, password: "Str0ng!Pass123" }) });
    const bareJson = await bare.json().catch(() => ({}));
    check("a request with no CSRF token is still refused", bare.status === 403 && /CSRF/i.test(bareJson.message ?? ""), `${bare.status} ${bareJson.message}`);
    check("and nothing was created by it", (await superAdmin()) === undefined);
    const api = new Session(base); await api.csrf();
    const wrong = await api.req("POST", "/api/admin/setup-super-admin", { token: "not-the-token", password: "Str0ng!Pass123" });
    check("with the CSRF token, a wrong setup token is refused by name", wrong.status === 403 && wrong.json?.message === "Invalid setup token", `${wrong.status} ${wrong.json?.message}`);
    check("and nothing was created by it", (await superAdmin()) === undefined);

    section("The page itself, in a browser");
    let chromium = null;
    try { ({ chromium } = await import("playwright")); } catch { /* no browser here */ }
    check("a browser is available for the by-use leg", !!chromium);
    if (chromium) {
      const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--no-proxy-server"] });
      try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        await page.goto(base + "/admin/setup", { waitUntil: "domcontentloaded" });
        check("the page opens with its form", (await page.locator("#setupForm").count()) === 1 && (await page.locator("h1").innerText()).includes("Super Admin Setup"));
        const submit = async (token, password) => {
          await page.fill("#token", token);
          await page.fill("#password", password);
          const [resp] = await Promise.all([
            page.waitForResponse((r) => r.url().endsWith("/api/admin/setup-super-admin") && r.request().method() === "POST", { timeout: 15_000 }),
            page.click("#submitBtn"),
          ]);
          await page.waitForFunction(() => document.getElementById("msg")?.style.display === "block");
          return { status: resp.status(), sentToken: !!resp.request().headers()["x-csrf-token"], text: await page.locator("#msg").innerText(), cls: await page.locator("#msg").getAttribute("class") };
        };

        const badToken = await submit("not-the-token", "Str0ng!Pass123");
        check("the page sends the CSRF token with its request", badToken.sentToken === true);
        check("a wrong setup token is answered by name, not by a CSRF refusal", badToken.status === 403 && badToken.text === "✗ Invalid setup token" && badToken.cls === "error", JSON.stringify(badToken));

        const weak = await submit(SETUP_TOKEN, "password");
        check("a weak password is answered with what it must contain", weak.status === 400 && /^✗ Password must contain: /.test(weak.text), JSON.stringify(weak));
        check("and nothing was created yet", (await superAdmin()) === undefined);

        const good = await submit(SETUP_TOKEN, "Str0ng!Pass123");
        check("the right token and a strong password succeed", good.status === 200 && good.text === "✓ Super Admin created successfully" && good.cls === "success", JSON.stringify(good));
        const row = await superAdmin();
        check("and the super admin exists", row?.is_super_admin === true && row?.is_admin === true, JSON.stringify(row));

        const once = await submit(SETUP_TOKEN, "An0ther!Pass456");
        check("a second submission changes nothing: the super admin already exists", once.status === 200 && once.text === "✓ Super Admin already exists", JSON.stringify(once));
      } finally { await browser.close(); }

      const first = await new Session(base).login(email, "Str0ng!Pass123");
      check("the super admin signs in with the password that was set", first.status === 200, `${first.status} ${first.json?.message ?? ""}`);
      const second = await new Session(base).login(email, "An0ther!Pass456");
      check("and not with the password from the second submission", second.status === 401, `${second.status}`);
    }
  } finally {
    await stopServer(srv);
    // The fictitious super admin is removed when nothing else points at it.
    await db.query("DELETE FROM users WHERE email=$1", [email]).catch(() => {});
  }
}
