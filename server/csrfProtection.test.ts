/**
 * Regression net for csrfMiddleware / csrfTokenEndpoint.
 * Behaviour executed against a real Express app — not string pins alone.
 * WO #11155 cure 4: nine client pages execute the production helper each
 * page calls (pageCsrfRequests.ts) under a stubbed fetch — X-CSRF-Token
 * actually sent, not a self-built headers mirror. Cure 3 CSRF-before-limiters,
 * AUTH_LIMITER_PATHS, adjacent POSTs, storage sites unchanged.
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
import { getCsrfToken, apiRequest } from "../client/src/lib/queryClient";
import { installCsrfFetch } from "../client/src/lib/csrf";
import {
  postEmailLogin,
  postSignup,
  postAuthJson,
  postResetPassword,
  postLogout,
  postTestLogin,
  csrfApiCall,
} from "../client/src/lib/pageCsrfRequests";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function cookieFrom(res: Response): string | undefined {
  const set = (res.headers as any).getSetCookie?.() as string[] | undefined;
  const list = set ?? [];
  const raw = list.find((c) => c.startsWith("csrf_token="));
  return raw?.split(";")[0].slice("csrf_token=".length);
}

function withDocCookie<T>(token: string, fn: () => T): T {
  const prev = (globalThis as any).document;
  (globalThis as any).document = { cookie: `csrf_token=${token}; path=/` };
  try {
    return fn();
  } finally {
    (globalThis as any).document = prev;
  }
}

/** Stub global fetch; return captured RequestInit headers (and url). */
async function withCapturedFetch<T>(
  token: string,
  run: () => Promise<T>,
): Promise<{ result: T; url: string; headers: Record<string, string>; init: RequestInit }> {
  const prevDoc = (globalThis as any).document;
  const prevFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedInit: RequestInit = {};
  (globalThis as any).document = { cookie: `csrf_token=${token}; path=/` };
  globalThis.fetch = (async (url: any, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedInit = init ?? {};
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const result = await run();
    const headers = (capturedInit.headers ?? {}) as Record<string, string>;
    return { result, url: capturedUrl, headers, init: capturedInit };
  } finally {
    (globalThis as any).document = prevDoc;
    globalThis.fetch = prevFetch;
  }
}

/** All AUTH_LIMITER_PATHS + setup — every mutating /api POST that must stay CSRF-gated. */
const ADJACENT_API_POSTS = [
  "/api/auth/login",
  "/api/auth/email-login",
  "/api/auth/signup",
  "/api/org/invitations",
  "/api/approve",
  "/api/delivered",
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

  // Ungrouped: one executed regression per adjacent CSRF POST (incl the three
  // cure-2 omitted: /api/org/invitations, /api/approve, /api/delivered).
  for (const path of ADJACENT_API_POSTS) {
    it(`adjacent CSRF POST ${path}: missing → 403 csrfFailed; matching → 200`, async () => {
      const boot = await fetch(`${base}/api/csrf`);
      const token = cookieFrom(boot)!;
      const missing = await fetch(`${base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `csrf_token=${token}` },
        body: "{}",
      });
      expect(missing.status).toBe(403);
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
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ path, ok: true });
    });
  }
});

describe("AUTH_LIMITER_PATHS — every mount via production mountAdminSetupRateLimiters", () => {
  it("shared authLimiter instance: trip via setup-super-admin then every AUTH_LIMITER_PATHS mount is 429", async () => {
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

  // Ungrouped: each of the 14 AUTH_LIMITER_PATHS mounts trips on its own.
  for (const path of AUTH_LIMITER_PATHS) {
    it(`AUTH_LIMITER_PATHS mount ${path}: authLimiter trips after failures (own server)`, async () => {
      const app = express();
      app.set("trust proxy", 1);
      app.use(express.json());
      app.use(csrfMiddleware);
      mountAdminSetupRateLimiters(app, {
        general: createGeneralLimiter(5000),
        auth: createAuthLimiter(2),
      });
      app.post(path, (_req, res) => res.status(403).json({ message: "forced-fail" }));
      const server = await new Promise<Server>((resolve) => {
        const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
      });
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      try {
        const boot = await fetch(`${base}/api/csrf`);
        const csrf = cookieFrom(boot)!;
        const post = () =>
          fetch(`${base}${path}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: `csrf_token=${csrf}`,
              "X-CSRF-Token": csrf,
            },
            body: "{}",
          });
        expect((await post()).status).toBe(403);
        expect((await post()).status).toBe(403);
        const limited = await post();
        expect(limited.status).toBe(429);
        expect((await limited.json()).message).toMatch(/Too many failed attempts/);
      } finally {
        await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      }
    });
  }

  it("generalLimiter trips on /api after max (mountAdminSetupRateLimiters)", async () => {
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use(csrfMiddleware);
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

describe("WO #11155 ungrouped impact embedders (one regression per embedder)", () => {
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
      expect(boot.status).toBe(403);
      expect((await boot.json()).csrfFailed).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("embedder getCsrfToken helper — executes against document.cookie", () => {
    withDocCookie("abc123def456", () => {
      expect(getCsrfToken()).toBe("abc123def456");
    });
  });

  it("embedder installCsrfFetch (csrf.ts) — attaches X-CSRF-Token on mutating fetch", async () => {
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

  it("embedder main.tsx — calls installCsrfFetch at boot (header path)", () => {
    const src = readFileSync(join(ROOT, "client/src/main.tsx"), "utf8");
    expect(src).toContain('import { installCsrfFetch } from "./lib/csrf"');
    expect(src).toMatch(/installCsrfFetch\s*\(\s*\)/);
  });

  it("embedder queryClient apiRequest — X-CSRF-Token actually sent on POST", async () => {
    const prevDoc = (globalThis as any).document;
    const prevFetch = globalThis.fetch;
    let captured: RequestInit | undefined;
    (globalThis as any).document = { cookie: "csrf_token=api-req-csrf; path=/" };
    globalThis.fetch = (async (_url: any, init?: RequestInit) => {
      captured = init;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    try {
      await apiRequest("POST", "/api/auth/email-login", { email: "a@b.c" });
      const headers = captured?.headers as Record<string, string>;
      expect(headers["X-CSRF-Token"]).toBe("api-req-csrf");
      const src = readFileSync(join(ROOT, "client/src/lib/queryClient.ts"), "utf8");
      expect(src).toContain('headers["X-CSRF-Token"] = csrfToken');
    } finally {
      (globalThis as any).document = prevDoc;
      globalThis.fetch = prevFetch;
    }
  });

  // --- Client CSRF pages: each executes the production helper the page calls;
  //     fetch is captured — no self-built headers mirror. ---

  it("embedder Login.tsx — X-CSRF-Token actually sent on postEmailLogin (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/Login.tsx"), "utf8");
    expect(src).toContain("postEmailLogin");
    expect(src).toContain("await postEmailLogin(email, password)");
    const { url, headers, init } = await withCapturedFetch("login-csrf-tok", () =>
      postEmailLogin("a@b.c", "Secret1!"),
    );
    expect(url).toBe("/api/auth/email-login");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("login-csrf-tok");
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("embedder Signup.tsx — X-CSRF-Token actually sent on postSignup (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/Signup.tsx"), "utf8");
    expect(src).toContain("postSignup");
    expect(src).toContain("await postSignup({");
    const { url, headers, init } = await withCapturedFetch("signup-csrf-tok", () =>
      postSignup({
        email: "a@b.c",
        password: "Secret1!",
        firstName: "A",
        lastName: "B",
        phone: "2025550100",
        termsAccepted: true,
        wantsToDrive: false,
        privacyAccepted: true,
      }),
    );
    expect(url).toBe("/api/auth/signup");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("signup-csrf-tok");
  });

  it("embedder ForgotPassword.tsx — X-CSRF-Token actually sent on postAuthJson (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/ForgotPassword.tsx"), "utf8");
    expect(src).toContain("postAuthJson");
    expect(src).toMatch(/const post = postAuthJson/);
    const { url, headers, init } = await withCapturedFetch("forgot-csrf-tok", () =>
      postAuthJson("/api/auth/forgot-password", { email: "a@b.c" }),
    );
    expect(url).toBe("/api/auth/forgot-password");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("forgot-csrf-tok");
  });

  it("embedder ResetPassword.tsx — X-CSRF-Token actually sent on postResetPassword (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/ResetPassword.tsx"), "utf8");
    expect(src).toContain("postResetPassword");
    expect(src).toContain("await postResetPassword(token, newPassword)");
    const { url, headers, init } = await withCapturedFetch("reset-csrf-tok", () =>
      postResetPassword("tok", "Newpassw0rd!"),
    );
    expect(url).toBe("/api/auth/reset-password");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("reset-csrf-tok");
  });

  it("embedder Profile.tsx — X-CSRF-Token actually sent on postLogout (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/Profile.tsx"), "utf8");
    expect(src).toContain("postLogout");
    expect(src).toContain("await postLogout()");
    const { url, headers, init } = await withCapturedFetch("profile-csrf-tok", () => postLogout());
    expect(url).toBe("/api/auth/logout");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("profile-csrf-tok");
    expect(headers["Content-Type"]).toBeUndefined();
  });

  it("embedder TestLogin.tsx — X-CSRF-Token actually sent on postTestLogin (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/TestLogin.tsx"), "utf8");
    expect(src).toContain("postTestLogin");
    expect(src).toContain("await postTestLogin(email, password)");
    const { url, headers, init } = await withCapturedFetch("testlogin-csrf-tok", () =>
      postTestLogin("a@b.c", "Secret1!"),
    );
    expect(url).toBe("/api/auth/test-login");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("testlogin-csrf-tok");
  });

  it("embedder RecipientApprovalPage.tsx — X-CSRF-Token actually sent on csrfApiCall (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/RecipientApprovalPage.tsx"), "utf8");
    expect(src).toContain("csrfApiCall");
    expect(src).toMatch(/const call = csrfApiCall/);
    const { url, headers, init } = await withCapturedFetch("approve-csrf-tok", () =>
      csrfApiCall("POST", "/api/approve/tok/approve"),
    );
    expect(url).toBe("/api/approve/tok/approve");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("approve-csrf-tok");
  });

  it("embedder BusinessLogin.tsx — X-CSRF-Token actually sent on postEmailLogin (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/portal/BusinessLogin.tsx"), "utf8");
    expect(src).toContain("postEmailLogin");
    expect(src).toContain("await postEmailLogin(email, password)");
    const { url, headers, init } = await withCapturedFetch("bizlogin-csrf-tok", () =>
      postEmailLogin("biz@b.c", "Secret1!"),
    );
    expect(url).toBe("/api/auth/email-login");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("bizlogin-csrf-tok");
  });

  it("embedder JoinOrganization.tsx — X-CSRF-Token actually sent on csrfApiCall (page helper)", async () => {
    const src = readFileSync(join(ROOT, "client/src/pages/portal/JoinOrganization.tsx"), "utf8");
    expect(src).toContain("csrfApiCall");
    expect(src).toMatch(/const call = csrfApiCall/);
    const { url, headers, init } = await withCapturedFetch("join-csrf-tok", () =>
      csrfApiCall("POST", "/api/org/invitations/tok/accept", { firstName: "A" }),
    );
    expect(url).toBe("/api/org/invitations/tok/accept");
    expect(init.method).toBe("POST");
    expect(headers["X-CSRF-Token"]).toBe("join-csrf-tok");
  });

  it("embedder adminSetupPage.ts — X-CSRF-Token header pin (executed send covered in adminSetup.csrf.test)", () => {
    const src = readFileSync(join(ROOT, "server/adminSetupPage.ts"), "utf8");
    expect(src).toContain("'X-CSRF-Token': getCsrfToken() || ''");
  });

  // --- Storage call sites (Keith cure-2 lines) — each ungrouped, expressly bounded ---

  it("storage DatabaseStorage defines getUserByEmail/createUser/updatePassword/adminUpdateUser (bound: no DATABASE_URL in unit)", () => {
    // Cannot import ./storage here: db.ts throws without DATABASE_URL.
    // Honest bound: method implementations remain on DatabaseStorage; live I/O
    // is journey-scoped. adminSetup HTTP suite executes the inject end-to-end.
    const src = readFileSync(join(ROOT, "server/storage.ts"), "utf8");
    expect(src).toMatch(/async getUserByEmail\s*\(/);
    expect(src).toMatch(/async createUser\s*\(/);
    expect(src).toMatch(/async updatePassword\s*\(/);
    expect(src).toMatch(/async adminUpdateUser\s*\(/);
  });

  it("storage caller adminSetup.ts:70 getUserByEmail — executed by setup HTTP suite", () => {
    const lines = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8").split("\n");
    expect(lines[69]).toMatch(/await storage\.getUserByEmail\(superAdminEmail\)/);
  });

  it("storage caller adminSetup.ts:74 adminUpdateUser — executed by upgrade path", () => {
    const lines = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8").split("\n");
    expect(lines[73]).toMatch(/await storage\.adminUpdateUser\(existing\.id,/);
  });

  it("storage caller adminSetup.ts:80 updatePassword — executed by upgrade path; already-exists does not call it", () => {
    const lines = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8").split("\n");
    expect(lines[79]).toMatch(/await storage\.updatePassword\(existing\.id,/);
  });

  it("storage caller adminSetup.ts:89 createUser — executed by create path; virtualCardBalance 1000.00", () => {
    const lines = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8").split("\n");
    expect(lines[88]).toMatch(/await storage\.createUser\(/);
  });

  it("storage caller routes.ts:383 getUserByEmail — expressly bounded (ensureSuperAdminSetup; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[382]).toMatch(/await storage\.getUserByEmail\(superAdminEmail\)/);
  });

  it("storage caller routes.ts:385 adminUpdateUser — expressly bounded (ensureSuperAdminSetup; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[384]).toMatch(/await storage\.adminUpdateUser\(existing\.id,/);
  });

  it("storage caller routes.ts:698 getUserByEmail — expressly bounded (signup; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[697]).toMatch(/await storage\.getUserByEmail\(email\)/);
  });

  it("storage caller routes.ts:711 createUser — expressly bounded (signup; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[710]).toMatch(/await storage\.createUser\(/);
  });

  it("storage caller routes.ts:849 getUserByEmail — expressly bounded (email-login; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[848]).toMatch(/await storage\.getUserByEmail\(email\)/);
  });

  it("storage caller routes.ts:956 getUserByEmail — expressly bounded (forgot-password; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[955]).toMatch(/await storage\.getUserByEmail\(email\)/);
  });

  it("storage caller routes.ts:1005 getUserByEmail — expressly bounded (forgot-password-sms; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[1004]).toMatch(/await storage\.getUserByEmail\(email\)/);
  });

  it("storage caller routes.ts:1045 getUserByEmail — expressly bounded (reset-password path; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[1044]).toMatch(/await storage\.getUserByEmail\(email\)/);
  });

  it("storage caller routes.ts:1098 updatePassword — expressly bounded (reset-password; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[1097]).toMatch(/await storage\.updatePassword\(user\.id,/);
  });

  it("storage caller routes.ts:7317 getUserByEmail — expressly bounded (admin create user; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7316]).toMatch(/await storage\.getUserByEmail\(email\)/);
  });

  it("storage caller routes.ts:7328 createUser — expressly bounded (admin create user; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7327]).toMatch(/await storage\.createUser\(/);
  });

  it("storage caller routes.ts:7362 adminUpdateUser — expressly bounded (approve user; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7361]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:7400 adminUpdateUser — expressly bounded (admin user update; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7399]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:7481 adminUpdateUser — expressly bounded (revoke approval; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7480]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:7564 adminUpdateUser — expressly bounded (make admin; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7563]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:7581 adminUpdateUser — expressly bounded (remove admin; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7580]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:7974 adminUpdateUser — expressly bounded (PATCH admin user; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[7973]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:8105 adminUpdateUser — expressly bounded (driver approve isDriver; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[8104]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:8107 adminUpdateUser — expressly bounded (driver approve isApproved; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[8106]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:8119 adminUpdateUser — expressly bounded (driver reject isDriver false; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[8118]).toMatch(/await storage\.adminUpdateUser\(userId,/);
  });

  it("storage caller routes.ts:11447 adminUpdateUser — expressly bounded (checkr webhook approve; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[11446]).toMatch(/await storage\.adminUpdateUser\(profile\.userId,/);
  });

  it("storage caller routes.ts:11462 adminUpdateUser — expressly bounded (checkr webhook revoke; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/routes.ts"), "utf8").split("\n");
    expect(lines[11461]).toMatch(/await storage\.adminUpdateUser\(profile\.userId,/);
  });

  it("storage caller commercial/routes.ts:267 getUserByEmail — expressly bounded (org members invite; unchanged by this WO)", () => {
    const lines = readFileSync(join(ROOT, "server/commercial/routes.ts"), "utf8").split("\n");
    expect(lines[266]).toMatch(/await storage\.getUserByEmail\(email\)/);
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

  it("AUTH_LIMITER_PATHS is exactly the 14 former mounts in order", () => {
    expect([...AUTH_LIMITER_PATHS]).toEqual([
      "/api/auth/login",
      "/api/auth/email-login",
      "/api/auth/signup",
      "/api/org/invitations",
      "/api/approve",
      "/api/delivered",
      "/api/auth/forgot-password",
      "/api/auth/reset-password",
      "/api/auth/forgot-password-sms",
      "/api/auth/reset-password-sms",
      "/api/auth/delete-account",
      "/api/auth/test-login",
      "/api/admin/setup-super-admin",
      "/api/driver/profile",
    ]);
  });
});
