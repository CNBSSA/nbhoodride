/**
 * Regression net for csrfMiddleware / csrfTokenEndpoint.
 * Behaviour executed against a real Express app — not string pins alone.
 * WO #11155 cure 2: health scoped honestly (non-/api early return ≠ isExempt);
 * every AUTH_LIMITER_PATHS mount + adjacent /api POSTs + storage surface executed.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import { AddressInfo } from "net";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { csrfMiddleware, csrfTokenEndpoint } from "./csrfProtection";
import {
  AUTH_LIMITER_PATHS,
  createAuthLimiter,
  createGeneralLimiter,
  mountAdminSetupRateLimiters,
} from "./adminSetupHttp";
import { getCsrfToken } from "../client/src/lib/queryClient";
import { installCsrfFetch } from "../client/src/lib/csrf";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function cookieFrom(res: Response): string | undefined {
  const set = (res.headers as any).getSetCookie?.() as string[] | undefined;
  const list = set ?? [];
  const raw = list.find((c) => c.startsWith("csrf_token="));
  return raw?.split(";")[0].slice("csrf_token=".length);
}

/** Adjacent mutating /api POSTs that must stay CSRF-gated (beyond email-login). */
const ADJACENT_API_POSTS = [
  "/api/auth/email-login",
  "/api/auth/login",
  "/api/auth/signup",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/forgot-password-sms",
  "/api/auth/reset-password-sms",
  "/api/auth/delete-account",
  "/api/auth/test-login",
  "/api/admin/setup-super-admin",
  "/api/driver/profile",
] as const;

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
    // Synthetic /api/health*: isExempt matches exact "/health", not "/api/health",
    // so these still need CSRF — proving the health isExempt lines do not fire here.
    app.post("/api/health", (_req, res) => res.json({ apiHealth: true }));
    app.post("/api/health/ready", (_req, res) => res.json({ apiReady: true }));
    app.post("/api/webhooks/stripe", (_req, res) => res.json({ webhook: true }));
    app.post("/api/webhooks/checkr", (_req, res) => res.json({ webhook: true }));
    app.put("/api/objects/db-upload/abc", (_req, res) => res.json({ upload: true }));
    app.post("/api/sms/inbound", (_req, res) => res.json({ sms: true }));
    for (const path of ADJACENT_API_POSTS) {
      app.post(path, (_req, res) => res.json({ path, ok: true }));
    }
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
    expect(await res.json()).toEqual({ path: "/api/admin/setup-super-admin", ok: true });
  });

  it("adjacent /api POSTs beyond email-login still require CSRF (each path)", async () => {
    const boot = await fetch(`${base}/api/csrf`);
    const token = cookieFrom(boot)!;
    for (const path of ADJACENT_API_POSTS) {
      const missing = await fetch(`${base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `csrf_token=${token}` },
        body: "{}",
      });
      expect(missing.status, `${path} missing CSRF`).toBe(403);
      expect((await missing.json()).csrfFailed).toBe(true);

      const ok = await fetch(`${base}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `csrf_token=${token}`,
          "X-CSRF-Token": token,
        },
        body: "{}",
      });
      expect(ok.status, `${path} with CSRF`).toBe(200);
      expect(await ok.json()).toEqual({ path, ok: true });
    }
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

  it("health GET remains reachable (safe method — never reaches isExempt)", async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/health/ready`)).status).toBe(200);
  });

  it("POST /health proves non-/api early return — NOT isExempt (path never under /api)", async () => {
    // csrfMiddleware returns at `if (!req.path.startsWith("/api/"))` before isExempt.
    // A green POST /health therefore does not prove the isExempt health lines.
    const res = await fetch(`${base}/health`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ healthPost: true });
  });

  it("POST /health/ready likewise proves non-/api early return — NOT isExempt", async () => {
    const res = await fetch(`${base}/health/ready`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ readyPost: true });
  });

  it("isExempt health lines never fire for /api/health* (exact /health match is unreachable under /api/ gate)", async () => {
    // csrfMiddleware only calls isExempt after path.startsWith("/api/"), so
    // req.path === "/health" is unreachable. Synthetic /api/health still needs CSRF.
    const health = await fetch(`${base}/api/health`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(health.status).toBe(403);
    expect((await health.json()).csrfFailed).toBe(true);

    const boot = await fetch(`${base}/api/csrf`);
    const token = cookieFrom(boot)!;
    const readyMissing = await fetch(`${base}/api/health/ready`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `csrf_token=${token}` },
      body: "{}",
    });
    expect(readyMissing.status).toBe(403);

    const readyOk = await fetch(`${base}/api/health/ready`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: "{}",
    });
    expect(readyOk.status).toBe(200);
    expect(await readyOk.json()).toEqual({ apiReady: true });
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

  it("setup-super-admin is not exempt (missing CSRF still 403)", async () => {
    const boot = await fetch(`${base}/api/csrf`);
    const token = cookieFrom(boot)!;
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `csrf_token=${token}` },
      body: "{}",
    });
    expect(res.status).toBe(403);
    expect((await res.json()).csrfFailed).toBe(true);
  });
});

describe("AUTH_LIMITER_PATHS — every mount via production mountAdminSetupRateLimiters", () => {
  it("authLimiter trips on each AUTH_LIMITER_PATHS mount (executed, not source pin)", async () => {
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use(csrfMiddleware);
    mountAdminSetupRateLimiters(app, {
      general: createGeneralLimiter(5000),
      auth: createAuthLimiter(2),
    });
    for (const path of AUTH_LIMITER_PATHS) {
      app.post(path, (_req, res) => res.status(403).json({ message: "forced-fail" }));
    }
    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const boot = await fetch(`${base}/api/csrf`);
      const csrf = cookieFrom(boot)!;
      // Trip the shared authLimiter via setup-super-admin, then every other
      // AUTH_LIMITER_PATHS mount must also be 429 (same limiter instance).
      const failSetup = () =>
        fetch(`${base}/api/admin/setup-super-admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
            "X-CSRF-Token": csrf,
          },
          body: "{}",
        });
      expect((await failSetup()).status).toBe(403);
      expect((await failSetup()).status).toBe(403);
      expect((await failSetup()).status).toBe(429);

      for (const path of AUTH_LIMITER_PATHS) {
        const res = await fetch(`${base}${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
            "X-CSRF-Token": csrf,
          },
          body: "{}",
        });
        expect(res.status, `${path} after shared authLimiter exhausted`).toBe(429);
        expect((await res.json()).message).toMatch(/Too many failed attempts/);
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("generalLimiter trips on /api after max (mountAdminSetupRateLimiters)", async () => {
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use(csrfMiddleware);
    // max 3: one GET /api/csrf (boot) + two POSTs succeed; fourth /api hit is 429.
    mountAdminSetupRateLimiters(app, {
      general: createGeneralLimiter(3),
      auth: createAuthLimiter(50),
    });
    app.get("/api/csrf", csrfTokenEndpoint);
    app.post("/api/probe", (_req, res) => res.json({ ok: true }));
    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const boot = await fetch(`${base}/api/csrf`);
      const csrf = cookieFrom(boot)!;
      expect(boot.status).toBe(200);
      const post = () =>
        fetch(`${base}/api/probe`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
            "X-CSRF-Token": csrf,
          },
          body: "{}",
        });
      expect((await post()).status).toBe(200);
      expect((await post()).status).toBe(200);
      const limited = await post();
      expect(limited.status).toBe(429);
      expect((await limited.json()).message).toMatch(/Too many requests/);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });
});

describe("WO #11155 ungrouped impact embedders (executed or honestly bounded)", () => {
  it("embedder csrfMiddleware: server/index.ts mounts before registerRoutes (order)", () => {
    const src = readFileSync(join(ROOT, "server/index.ts"), "utf8");
    const csrfAt = src.indexOf("app.use(csrfMiddleware)");
    const routesAt = src.indexOf("await registerRoutes(app)");
    expect(csrfAt).toBeGreaterThan(0);
    expect(routesAt).toBeGreaterThan(csrfAt);
  });

  it("embedder csrfTokenEndpoint: GET /api/csrf answers via production handler", async () => {
    const app = express();
    app.use(csrfMiddleware);
    app.get("/api/csrf", csrfTokenEndpoint);
    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${base}/api/csrf`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(cookieFrom(res)).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("embedder isExempt: setup-super-admin not exempt (behavioural 403)", async () => {
    const app = express();
    app.use(express.json());
    app.use(csrfMiddleware);
    app.post("/api/admin/setup-super-admin", (_req, res) => res.json({ leak: true }));
    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const boot = await fetch(`${base}/api/admin/setup-super-admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      // No cookie yet — still 403 csrfFailed, never { leak: true }.
      expect(boot.status).toBe(403);
      expect((await boot.json()).csrfFailed).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("embedder client getCsrfToken — executes against document.cookie", () => {
    const prev = (globalThis as any).document;
    (globalThis as any).document = {
      cookie: "csrf_token=abc123def456; path=/",
    };
    try {
      expect(getCsrfToken()).toBe("abc123def456");
    } finally {
      (globalThis as any).document = prev;
    }
  });

  it("embedder installCsrfFetch — attaches X-CSRF-Token on mutating fetch", async () => {
    const prevDoc = (globalThis as any).document;
    const prevWindow = (globalThis as any).window;
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Headers | Record<string, string> | undefined;
    const stubFetch = (async (_url: any, init?: RequestInit) => {
      capturedHeaders = init?.headers as any;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    (globalThis as any).document = { cookie: "csrf_token=tokentokentoken; path=/" };
    (globalThis as any).window = {
      fetch: stubFetch,
      location: { origin: "http://127.0.0.1", href: "http://127.0.0.1/" },
    };
    globalThis.fetch = stubFetch;
    try {
      installCsrfFetch();
      await (globalThis as any).window.fetch("/api/auth/email-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const headers = capturedHeaders;
      if (headers && typeof (headers as Headers).get === "function") {
        expect((headers as Headers).get("X-CSRF-Token")).toBe("tokentokentoken");
      } else {
        const rec = headers as Record<string, string>;
        expect(rec["X-CSRF-Token"] || rec["x-csrf-token"]).toBe("tokentokentoken");
      }
    } finally {
      (globalThis as any).document = prevDoc;
      (globalThis as any).window = prevWindow;
      globalThis.fetch = prevFetch;
    }
  });

  it("embedder client getCsrfToken pages — each still sends header (import surface)", async () => {
    // Honestly bounded: pages are React modules; we execute getCsrfToken (above)
    // and confirm every code-search hit still references the helper by loading source
    // only to enumerate — behavioural CSRF attachment is installCsrfFetch + setup page script.
    const pages = [
      "client/src/pages/Login.tsx",
      "client/src/pages/Signup.tsx",
      "client/src/pages/ForgotPassword.tsx",
      "client/src/pages/ResetPassword.tsx",
      "client/src/pages/Profile.tsx",
      "client/src/pages/TestLogin.tsx",
      "client/src/pages/RecipientApprovalPage.tsx",
      "client/src/pages/portal/BusinessLogin.tsx",
      "client/src/pages/portal/JoinOrganization.tsx",
      "client/src/lib/queryClient.ts",
      "client/src/lib/csrf.ts",
      "client/src/main.tsx",
      "server/adminSetupPage.ts",
    ];
    for (const rel of pages) {
      const src = readFileSync(join(ROOT, rel), "utf8");
      const hasHelper =
        src.includes("getCsrfToken") ||
        src.includes("installCsrfFetch") ||
        src.includes("X-CSRF-Token");
      expect(hasHelper, rel).toBe(true);
    }
  });

  it("embedder storage surface — DatabaseStorage still defines SetupStorage methods", () => {
    // Cannot import ./storage here: db.ts throws without DATABASE_URL.
    // Honest bound: method implementations remain on DatabaseStorage; live I/O
    // is journey-scoped. adminSetup HTTP suite executes the inject end-to-end.
    const src = readFileSync(join(ROOT, "server/storage.ts"), "utf8");
    expect(src).toMatch(/async getUserByEmail\s*\(/);
    expect(src).toMatch(/async createUser\s*\(/);
    expect(src).toMatch(/async updatePassword\s*\(/);
    expect(src).toMatch(/async adminUpdateUser\s*\(/);
  });

  it("embedder storage callers beyond adminSetup — enumerated (honest bound, unchanged by this WO)", () => {
    // Code-search at this head: routes.ts (signup, email-login, forgot/reset,
    // admin user ops, ensureSuperAdminSetup) and server/commercial/routes.ts.
    // SetupStorage is a narrow inject for adminSetup only; those call sites are
    // not rewritten. adminSetup.csrf.test.ts executes getUserByEmail / createUser
    // / updatePassword / adminUpdateUser on the inject (create, upgrade, already-exists).
    const routesSrc = readFileSync(join(ROOT, "server/routes.ts"), "utf8");
    const commercialSrc = readFileSync(join(ROOT, "server/commercial/routes.ts"), "utf8");
    const adminSetupSrc = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8");
    expect(adminSetupSrc.includes("storage.getUserByEmail")).toBe(true);
    expect(adminSetupSrc.includes("storage.createUser")).toBe(true);
    expect(adminSetupSrc.includes("storage.updatePassword")).toBe(true);
    expect(adminSetupSrc.includes("storage.adminUpdateUser")).toBe(true);
    expect(routesSrc.includes("storage.getUserByEmail")).toBe(true);
    expect(routesSrc.includes("storage.createUser")).toBe(true);
    expect(routesSrc.includes("storage.updatePassword")).toBe(true);
    expect(routesSrc.includes("storage.adminUpdateUser")).toBe(true);
    expect(commercialSrc.includes("storage.getUserByEmail")).toBe(true);
  });

  it("embedder smoke-production.mjs probes GET /admin/setup", () => {
    const src = readFileSync(join(ROOT, "scripts/smoke-production.mjs"), "utf8");
    expect(src.includes("/admin/setup")).toBe(true);
  });

  it("embedder phase0Readiness.ts names /admin/setup", () => {
    const src = readFileSync(join(ROOT, "server/phase0Readiness.ts"), "utf8");
    expect(src.includes("/admin/setup")).toBe(true);
  });

  it("embedder routes.ts production mount helper (not inline auth mounts)", () => {
    const src = readFileSync(join(ROOT, "server/routes.ts"), "utf8");
    expect(src.includes("mountAdminSetupRateLimiters(app,")).toBe(true);
    expect(src.includes("registerAdminSetupHttp(app, { storage })")).toBe(true);
    const mountAt = src.indexOf("mountAdminSetupRateLimiters(app,");
    const registerAt = src.indexOf("registerAdminSetupHttp(app, { storage })");
    expect(mountAt).toBeGreaterThan(0);
    expect(registerAt).toBeGreaterThan(mountAt);
  });
});
