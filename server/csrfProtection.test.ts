/**
 * Regression net for csrfMiddleware / isExempt / csrfTokenEndpoint.
 * Behaviour executed against a real Express app — not string pins alone.
 * WO #11155: health exemptions proved with non-safe methods; embedders enumerated.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import { AddressInfo } from "net";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { csrfMiddleware, csrfTokenEndpoint } from "./csrfProtection";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function cookieFrom(res: Response): string | undefined {
  const set = (res.headers as any).getSetCookie?.() as string[] | undefined;
  const list = set ?? [];
  const raw = list.find((c) => c.startsWith("csrf_token="));
  return raw?.split(";")[0].slice("csrf_token=".length);
}

describe("csrfMiddleware", () => {
  let server: Server;
  let base = "";

  beforeAll(async () => {
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use(csrfMiddleware);
    app.get("/api/csrf", csrfTokenEndpoint);
    app.get("/health", (_req, res) => res.json({ ok: true }));
    app.get("/health/ready", (_req, res) => res.json({ ok: true }));
    app.post("/health", (_req, res) => res.json({ healthPost: true }));
    app.post("/health/ready", (_req, res) => res.json({ readyPost: true }));
    app.post("/api/webhooks/stripe", (_req, res) => res.json({ webhook: true }));
    app.post("/api/webhooks/checkr", (_req, res) => res.json({ webhook: true }));
    app.put("/api/objects/db-upload/abc", (_req, res) => res.json({ upload: true }));
    app.post("/api/sms/inbound", (_req, res) => res.json({ sms: true }));
    app.post("/api/auth/email-login", (_req, res) => res.json({ login: true }));
    app.post("/api/admin/setup-super-admin", (_req, res) => res.json({ setup: true }));
    app.post("/not-api/thing", (_req, res) => res.json({ outside: true }));

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  it("issues a csrf_token cookie on a safe GET", async () => {
    const res = await fetch(`${base}/api/csrf`);
    expect(res.status).toBe(200);
    expect(cookieFrom(res)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("missing CSRF refused 403 on /api/admin/setup-super-admin", async () => {
    const boot = await fetch(`${base}/api/csrf`);
    const token = cookieFrom(boot)!;
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `csrf_token=${token}` },
      body: JSON.stringify({ token: "disp", password: "DispPass1!" }),
    });
    const body = await res.json();
    expect(res.status).toBe(403);
    expect(body.csrfFailed).toBe(true);
  });

  it("wrong CSRF refused 403 on /api/admin/setup-super-admin", async () => {
    const boot = await fetch(`${base}/api/csrf`);
    const token = cookieFrom(boot)!;
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": "0000000000000000000000000000000000000000000000000000000000000000",
      },
      body: JSON.stringify({ token: "disp", password: "DispPass1!" }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).csrfFailed).toBe(true);
  });

  it("matching CSRF allows /api/admin/setup-super-admin through middleware", async () => {
    const boot = await fetch(`${base}/api/csrf`);
    const token = cookieFrom(boot)!;
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: JSON.stringify({ token: "disp", password: "DispPass1!" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ setup: true });
  });

  it("other /api POST still requires CSRF (email-login unchanged)", async () => {
    const boot = await fetch(`${base}/api/csrf`);
    const token = cookieFrom(boot)!;
    const missing = await fetch(`${base}/api/auth/email-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `csrf_token=${token}` },
      body: "{}",
    });
    expect(missing.status).toBe(403);
    const ok = await fetch(`${base}/api/auth/email-login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: "{}",
    });
    expect(ok.status).toBe(200);
  });

  it("named exemptions unchanged: stripe webhook", async () => {
    const res = await fetch(`${base}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ webhook: true });
  });

  it("named exemptions unchanged: checkr webhook", async () => {
    const res = await fetch(`${base}/api/webhooks/checkr`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
  });

  it("health GET remains reachable (safe method)", async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/health/ready`)).status).toBe(200);
  });

  it("health exemption proved with non-safe POST (not merely safe GET)", async () => {
    const res = await fetch(`${base}/health`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ healthPost: true });
  });

  it("health/ready exemption proved with non-safe POST (not merely safe GET)", async () => {
    const res = await fetch(`${base}/health/ready`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ readyPost: true });
  });

  it("named exemptions unchanged: db-upload PUT", async () => {
    const res = await fetch(`${base}/api/objects/db-upload/abc`, { method: "PUT", body: "x" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ upload: true });
  });

  it("named exemptions unchanged: sms inbound", async () => {
    const res = await fetch(`${base}/api/sms/inbound`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sms: true });
  });

  it("non-/api POST is not CSRF-gated", async () => {
    const res = await fetch(`${base}/not-api/thing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
  });
});

describe("WO #11155 ungrouped impact embedders (bounded regression per embedder)", () => {
  it("embedder csrfMiddleware: server/index.ts mounts it", () => {
    const src = readFileSync(join(ROOT, "server/index.ts"), "utf8");
    expect(src).toContain('import { csrfMiddleware } from "./csrfProtection"');
    expect(src).toContain("app.use(csrfMiddleware)");
  });

  it("embedder isExempt: csrfProtection.ts keeps setup-super-admin out of exemptions", () => {
    const src = readFileSync(join(ROOT, "server/csrfProtection.ts"), "utf8");
    expect(src).toContain('if (req.path === "/health" || req.path === "/health/ready") return true;');
    expect(src).not.toMatch(/setup-super-admin/);
  });

  it("embedder csrfTokenEndpoint: routes.ts registers GET /api/csrf", () => {
    const src = readFileSync(join(ROOT, "server/routes.ts"), "utf8");
    expect(src).toContain("csrfTokenEndpoint");
    expect(src).toMatch(/app\.get\(\s*['"]\/api\/csrf['"]\s*,\s*csrfTokenEndpoint/);
  });

  it("embedder cookie issuance: csrfProtection issues csrf_token cookie name", () => {
    const src = readFileSync(join(ROOT, "server/csrfProtection.ts"), "utf8");
    expect(src).toContain('const COOKIE_NAME = "csrf_token"');
    expect(src).toContain("res.cookie(COOKIE_NAME, token");
  });

  it("embedder client getCsrfToken — queryClient.ts", () => {
    const src = readFileSync(join(ROOT, "client/src/lib/queryClient.ts"), "utf8");
    expect(src).toContain("export function getCsrfToken()");
    expect(src).toContain("csrf_token=");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — Login.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/Login.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — Signup.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/Signup.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — ForgotPassword.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/ForgotPassword.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — ResetPassword.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/ResetPassword.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — Profile.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/Profile.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — TestLogin.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/TestLogin.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — RecipientApprovalPage.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/RecipientApprovalPage.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — BusinessLogin.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/portal/BusinessLogin.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder client getCsrfToken page — JoinOrganization.tsx", () => {
    const src = readFileSync(join(ROOT, "client/src/pages/portal/JoinOrganization.tsx"), "utf8");
    expect(src).toContain("getCsrfToken");
    expect(src).toContain("X-CSRF-Token");
  });

  it("embedder installCsrfFetch — client/src/lib/csrf.ts", () => {
    const src = readFileSync(join(ROOT, "client/src/lib/csrf.ts"), "utf8");
    expect(src).toContain("export function installCsrfFetch()");
    expect(src).toContain("X-CSRF-Token");
    expect(src).toContain('const COOKIE_NAME = "csrf_token"');
  });

  it("embedder main.tsx calls installCsrfFetch at boot", () => {
    const src = readFileSync(join(ROOT, "client/src/main.tsx"), "utf8");
    expect(src).toContain('import { installCsrfFetch } from "./lib/csrf"');
    expect(src).toContain("installCsrfFetch()");
  });

  it("embedder GET /admin/setup — registerAdminSetupHttp in adminSetupHttp.ts", () => {
    const src = readFileSync(join(ROOT, "server/adminSetupHttp.ts"), "utf8");
    expect(src).toContain('app.get("/admin/setup"');
    expect(src).toContain("getAdminSetupPageHtml()");
  });

  it("embedder POST setup — registerAdminSetupHttp calls handleSetupSuperAdmin", () => {
    const src = readFileSync(join(ROOT, "server/adminSetupHttp.ts"), "utf8");
    expect(src).toContain('app.post("/api/admin/setup-super-admin"');
    expect(src).toContain("handleSetupSuperAdmin(req, res, deps)");
  });

  it("embedder generalLimiter factory — createGeneralLimiter used by routes.ts", () => {
    const http = readFileSync(join(ROOT, "server/adminSetupHttp.ts"), "utf8");
    const routes = readFileSync(join(ROOT, "server/routes.ts"), "utf8");
    expect(http).toContain("export function createGeneralLimiter");
    expect(routes).toContain("createGeneralLimiter()");
    expect(routes).toContain("app.use('/api', generalLimiter)");
  });

  it("embedder authLimiter factory — createAuthLimiter mounted on setup-super-admin in routes.ts", () => {
    const http = readFileSync(join(ROOT, "server/adminSetupHttp.ts"), "utf8");
    const routes = readFileSync(join(ROOT, "server/routes.ts"), "utf8");
    expect(http).toContain("export function createAuthLimiter");
    expect(routes).toContain("createAuthLimiter()");
    expect(routes).toContain("app.use('/api/admin/setup-super-admin', authLimiter)");
  });

  it("embedder storage getUserByEmail — adminSetup.ts calls storage.getUserByEmail", () => {
    const src = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8");
    expect(src).toContain("storage.getUserByEmail(superAdminEmail)");
  });

  it("embedder storage adminUpdateUser — non-admin upgrade path", () => {
    const src = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8");
    expect(src).toContain("await storage.adminUpdateUser(existing.id, {");
    expect(src).toContain("isSuperAdmin: true");
    expect(src).toContain("isAdmin: true");
    expect(src).toContain("isApproved: true");
    expect(src).toContain("isVerified: true");
  });

  it("embedder storage updatePassword — upgrade path only (not already-exists)", () => {
    const src = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8");
    expect(src).toContain("await storage.updatePassword(existing.id, hashedPassword)");
    expect(src).toContain('res.json({ message: "Super Admin already exists" })');
    const alreadyIdx = src.indexOf('res.json({ message: "Super Admin already exists" })');
    const upgradePwdIdx = src.indexOf("await storage.updatePassword(existing.id, hashedPassword)");
    expect(upgradePwdIdx).toBeGreaterThan(0);
    expect(upgradePwdIdx).toBeLessThan(alreadyIdx);
  });

  it("embedder storage createUser — pins virtualCardBalance 1000.00", () => {
    const src = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8");
    expect(src).toContain("await storage.createUser({");
    expect(src).toContain('virtualCardBalance: "1000.00"');
  });

  it("embedder smoke-production.mjs probes GET /admin/setup", () => {
    const src = readFileSync(join(ROOT, "scripts/smoke-production.mjs"), "utf8");
    expect(src).toContain('await check("GET /admin/setup", `${baseUrl}/admin/setup`)');
  });

  it("embedder phase0Readiness.ts names /admin/setup in super-admin checks", () => {
    const src = readFileSync(join(ROOT, "server/phase0Readiness.ts"), "utf8");
    expect(src).toContain("visit /admin/setup");
    expect(src).toContain("Visit /admin/setup with SUPER_ADMIN_SETUP_TOKEN");
    expect(src).toContain("complete /admin/setup");
  });

  it("embedder adjacent /api POST email-login still CSRF-gated (not newly exempt)", () => {
    const src = readFileSync(join(ROOT, "server/csrfProtection.ts"), "utf8");
    expect(src).not.toContain("/api/auth/email-login");
  });
});
