/**
 * WO #11155 — Super Admin Setup CSRF (Keith Gate 1 cure).
 *
 * Production entry path: csrfMiddleware (server/index.ts) + createGeneralLimiter /
 * createAuthLimiter / registerAdminSetupHttp (same exports registerRoutes uses).
 * Fictitious disposable data only. virtualCardBalance creation pin stays "1000.00".
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import { AddressInfo } from "net";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Script, createContext } from "node:vm";
import bcrypt from "bcrypt";
import { csrfMiddleware } from "./csrfProtection";
import { getAdminSetupPageHtml } from "./adminSetupPage";
import { handleSetupSuperAdmin, type SetupStorage } from "./adminSetup";
import {
  AUTH_LIMITER_PATHS,
  createAuthLimiter,
  createGeneralLimiter,
  mountAdminSetupRateLimiters,
  registerAdminSetupHttp,
} from "./adminSetupHttp";

const DISP_TOKEN = "disp-setup-token-wo11155";
const DISP_EMAIL = "wo11155-super@example.test";
const DISP_PASSWORD = "DispPass1!";
const WEAK_PASSWORD = "short";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function cookieFrom(res: Response): string | undefined {
  const set = (res.headers as any).getSetCookie?.() as string[] | undefined;
  const list = set ?? [];
  const raw = list.find((c) => c.startsWith("csrf_token="));
  return raw?.split(";")[0].slice("csrf_token=".length);
}

function memoryStorage(seed?: any): SetupStorage & {
  users: Map<string, any>;
  updatePasswordCalls: number;
  adminUpdateCalls: Array<Record<string, unknown>>;
  createUserCalls: Array<Record<string, unknown>>;
} {
  const users = new Map<string, any>();
  if (seed) users.set(String(seed.email).toLowerCase(), { ...seed });
  const api: SetupStorage & {
    users: Map<string, any>;
    updatePasswordCalls: number;
    adminUpdateCalls: Array<Record<string, unknown>>;
    createUserCalls: Array<Record<string, unknown>>;
  } = {
    users,
    updatePasswordCalls: 0,
    adminUpdateCalls: [],
    createUserCalls: [],
    async getUserByEmail(email) {
      return users.get(email.toLowerCase());
    },
    async adminUpdateUser(id, updates) {
      api.adminUpdateCalls.push({ id, ...updates });
      for (const u of users.values()) {
        if (u.id === id) Object.assign(u, updates);
      }
      return users.get([...users.keys()].find((k) => users.get(k)?.id === id)!)!;
    },
    async updatePassword(id, hashed) {
      api.updatePasswordCalls += 1;
      for (const u of users.values()) {
        if (u.id === id) u.password = hashed;
      }
    },
    async createUser(user) {
      api.createUserCalls.push({ ...user });
      const row = { id: "disp-created", ...user };
      users.set(String(user.email).toLowerCase(), row);
      return row;
    },
  };
  return api;
}

/** Index-order CSRF + production registerAdminSetupHttp + real limiter factories. */
async function listenProductionSetupApp(opts: {
  storage: SetupStorage;
  env: NodeJS.ProcessEnv;
  hashRounds?: number;
  generalMax?: number;
  authMax?: number;
}): Promise<{ server: Server; base: string }> {
  const app = express();
  app.set("trust proxy", 1);
  // server/index.ts order: body parser then csrfMiddleware, then registerRoutes mounts.
  app.use(express.json({ limit: "1mb" }));
  app.use(csrfMiddleware);
  mountAdminSetupRateLimiters(app, {
    general: createGeneralLimiter(opts.generalMax),
    auth: createAuthLimiter(opts.authMax),
  });
  registerAdminSetupHttp(app, {
    storage: opts.storage,
    env: opts.env,
    hashRounds: opts.hashRounds ?? 4,
  });
  const server = await new Promise<Server>((resolve) => {
    const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, base };
}

describe("production registration seam (registerRoutes uses the same mount helper)", () => {
  it("routes.ts calls mountAdminSetupRateLimiters then registerAdminSetupHttp (production mount)", () => {
    const routesSrc = readFileSync(join(ROOT, "server/routes.ts"), "utf8");
    expect(routesSrc).toMatch(/from\s+["']\.\/adminSetupHttp["']/);
    expect(routesSrc).toContain("mountAdminSetupRateLimiters");
    expect(routesSrc).toContain("registerAdminSetupHttp(app, { storage })");
    expect(routesSrc).toContain("createGeneralLimiter()");
    expect(routesSrc).toContain("createAuthLimiter()");
    expect(routesSrc).not.toMatch(/app\.get\(\s*['"]\/admin\/setup['"]/);
    expect(routesSrc).not.toMatch(/app\.post\(\s*['"]\/api\/admin\/setup-super-admin['"]/);
    // No hand-remount of general/auth paths — the helper owns them.
    expect(routesSrc).not.toMatch(/app\.use\(\s*['"]\/api['"]\s*,\s*generalLimiter\s*\)/);
    expect(routesSrc).not.toMatch(/app\.use\(\s*['"]\/api\/admin\/setup-super-admin['"]\s*,\s*authLimiter\s*\)/);
    const mountAt = routesSrc.indexOf("mountAdminSetupRateLimiters(app,");
    const registerAt = routesSrc.indexOf("registerAdminSetupHttp(app, { storage })");
    expect(mountAt).toBeGreaterThan(0);
    expect(registerAt).toBeGreaterThan(mountAt);
  });

  it("server/index.ts mounts csrfMiddleware before registerRoutes", () => {
    const indexSrc = readFileSync(join(ROOT, "server/index.ts"), "utf8");
    const csrfAt = indexSrc.indexOf("app.use(csrfMiddleware)");
    const routesAt = indexSrc.indexOf("await registerRoutes(app)");
    expect(csrfAt).toBeGreaterThan(0);
    expect(routesAt).toBeGreaterThan(csrfAt);
  });

  it("AUTH_LIMITER_PATHS enumerates every former routes.ts auth mount including setup", () => {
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

describe("CSRF → limiters → route order (behavioural; mount-after-route must bite)", () => {
  it("production order: csrfMiddleware then mountAdminSetupRateLimiters then registerAdminSetupHttp — authLimiter trips", async () => {
    const storage = memoryStorage();
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json({ limit: "1mb" }));
    app.use(csrfMiddleware);
    mountAdminSetupRateLimiters(app, {
      general: createGeneralLimiter(1000),
      auth: createAuthLimiter(2),
    });
    registerAdminSetupHttp(app, {
      storage,
      env: {
        SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
        SUPER_ADMIN_EMAIL: DISP_EMAIL,
      } as NodeJS.ProcessEnv,
      hashRounds: 4,
    });
    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const boot = await fetch(`${base}/admin/setup`);
      const csrf = cookieFrom(boot)!;
      const post = () =>
        fetch(`${base}/api/admin/setup-super-admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
            "X-CSRF-Token": csrf,
          },
          body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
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

  it("mount-after-route mutation bite: registerAdminSetupHttp before mountAdminSetupRateLimiters — authLimiter never trips", async () => {
    const storage = memoryStorage();
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json({ limit: "1mb" }));
    app.use(csrfMiddleware);
    // WRONG ORDER — route registered before limiter (the production mutation that must bite).
    registerAdminSetupHttp(app, {
      storage,
      env: {
        SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
        SUPER_ADMIN_EMAIL: DISP_EMAIL,
      } as NodeJS.ProcessEnv,
      hashRounds: 4,
    });
    mountAdminSetupRateLimiters(app, {
      general: createGeneralLimiter(1000),
      auth: createAuthLimiter(2),
    });
    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const boot = await fetch(`${base}/admin/setup`);
      const csrf = cookieFrom(boot)!;
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${base}/api/admin/setup-super-admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
            "X-CSRF-Token": csrf,
          },
          body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
        });
        statuses.push(res.status);
      }
      // Route handler ends the request before the late-mounted limiter runs.
      expect(statuses.every((s) => s === 403)).toBe(true);
      expect(statuses.includes(429)).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("CSRF-before-limiters behavioural: repeated missing-CSRF beyond authMax stay 403 csrfFailed (limiter unconsumed), then valid-CSRF failures trip 429", async () => {
    // One missing-CSRF POST at authMax 1 is 403 under BOTH csrf-first and limiter-first
    // (Keith cure-2 blocker 1). Prove order: missing-CSRF past the max never 429, then
    // valid-CSRF wrong-token failures still get a full authMax budget before 429.
    const storage = memoryStorage();
    const boot = await listenProductionSetupApp({
      storage,
      env: {
        SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
        SUPER_ADMIN_EMAIL: DISP_EMAIL,
      } as NodeJS.ProcessEnv,
      authMax: 1,
      generalMax: 1000,
    });
    try {
      const csrfRes = await fetch(`${boot.base}/admin/setup`);
      const csrf = cookieFrom(csrfRes)!;
      for (let i = 0; i < 4; i++) {
        const res = await fetch(`${boot.base}/api/admin/setup-super-admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
          },
          body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
        });
        expect(res.status, `missing-CSRF #${i + 1} must be 403 not 429`).toBe(403);
        expect((await res.json()).csrfFailed).toBe(true);
      }
      const fail = async () => {
        const res = await fetch(`${boot.base}/api/admin/setup-super-admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
            "X-CSRF-Token": csrf,
          },
          body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
        });
        return { status: res.status, body: await res.json() };
      };
      const first = await fail();
      expect(first.status).toBe(403);
      expect(first.body.csrfFailed).toBeUndefined();
      expect(first.body.message).toBe("Invalid setup token");
      const limited = await fail();
      expect(limited.status).toBe(429);
      expect(limited.body.message).toMatch(/Too many failed attempts/);
    } finally {
      await new Promise<void>((resolve, reject) => boot.server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("limiter-before-csrf mutation bite: missing-CSRF beyond authMax becomes 429 (proves the strong test distinguishes order)", async () => {
    const storage = memoryStorage();
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json({ limit: "1mb" }));
    // WRONG ORDER — limiters before csrfMiddleware (defect the strong test must catch).
    mountAdminSetupRateLimiters(app, {
      general: createGeneralLimiter(1000),
      auth: createAuthLimiter(1),
    });
    app.use(csrfMiddleware);
    registerAdminSetupHttp(app, {
      storage,
      env: {
        SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
        SUPER_ADMIN_EMAIL: DISP_EMAIL,
      } as NodeJS.ProcessEnv,
      hashRounds: 4,
    });
    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const csrfRes = await fetch(`${base}/admin/setup`);
      const csrf = cookieFrom(csrfRes)!;
      const missing = () =>
        fetch(`${base}/api/admin/setup-super-admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
          },
          body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
        });
      const first = await missing();
      expect(first.status).toBe(403);
      expect((await first.json()).csrfFailed).toBe(true);
      const second = await missing();
      // Limiter consumed the first failure → second missing-CSRF is 429, not csrfFailed.
      expect(second.status).toBe(429);
      expect((await second.json()).message).toMatch(/Too many failed attempts/);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });
});

describe("GET /admin/setup page CSRF wiring", () => {
  it("page fetch actually sends header matching cookie (executed page script)", async () => {
    const html = getAdminSetupPageHtml();
    expect(html).toContain("X-CSRF-Token");
    expect(html).toContain("getCsrfToken");

    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    const scriptBody = scriptMatch![1];

    const cookieVal = "aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899";
    let captured: { url?: string; init?: any } = {};
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      captured = { url, init };
      return {
        ok: true,
        json: async () => ({ message: "ok" }),
      };
    });

    const document = {
      cookie: `csrf_token=${cookieVal}; path=/`,
      getElementById(id: string) {
        if (id === "setupForm") {
          return {
            addEventListener(_ev: string, handler: (e: any) => void) {
              (document as any)._submit = handler;
            },
            reset() {},
          };
        }
        if (id === "submitBtn") return { disabled: false, textContent: "" };
        if (id === "msg") return { style: { display: "" }, className: "", textContent: "" };
        if (id === "token") return { value: DISP_TOKEN };
        if (id === "password") return { value: DISP_PASSWORD };
        return null;
      },
    };

    const ctx = createContext({
      document,
      fetch: fakeFetch,
      decodeURIComponent,
      console,
    });
    new Script(scriptBody).runInContext(ctx);
    await (document as any)._submit({ preventDefault() {} });

    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(captured.url).toBe("/api/admin/setup-super-admin");
    const headers = captured.init?.headers ?? {};
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["X-CSRF-Token"]).toBe(cookieVal);
    expect(JSON.parse(captured.init.body)).toEqual({ token: DISP_TOKEN, password: DISP_PASSWORD });
  });
});

describe("POST /api/admin/setup-super-admin via production registerAdminSetupHttp", () => {
  let server: Server;
  let base = "";
  let storage = memoryStorage();

  beforeAll(async () => {
    storage = memoryStorage();
    const boot = await listenProductionSetupApp({
      storage,
      env: {
        SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
        SUPER_ADMIN_EMAIL: DISP_EMAIL,
      } as NodeJS.ProcessEnv,
      hashRounds: 4,
      generalMax: 2000,
      authMax: 50,
    });
    server = boot.server;
    base = boot.base;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  beforeEach(() => {
    storage.users.clear();
    storage.updatePasswordCalls = 0;
    storage.adminUpdateCalls = [];
    storage.createUserCalls = [];
  });

  async function csrfPair() {
    const boot = await fetch(`${base}/admin/setup`);
    expect(boot.status).toBe(200);
    expect(boot.headers.get("content-type") ?? "").toMatch(/text\/html/);
    const token = cookieFrom(boot)!;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    return token;
  }

  it("GET /admin/setup returns html and issues csrf_token cookie", async () => {
    const token = await csrfPair();
    expect(token).toHaveLength(64);
    const html = await (await fetch(`${base}/admin/setup`)).text();
    expect(html).toContain("Super Admin Setup");
    expect(html).toContain("X-CSRF-Token");
  });

  it("missing CSRF refused 403", async () => {
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `csrf_token=${token}` },
      body: JSON.stringify({ token: DISP_TOKEN, password: DISP_PASSWORD }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).csrfFailed).toBe(true);
  });

  it("wrong CSRF refused 403", async () => {
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      },
      body: JSON.stringify({ token: DISP_TOKEN, password: DISP_PASSWORD }),
    });
    expect(res.status).toBe(403);
  });

  it("correct CSRF+valid fictitious setup token succeeds with full creation fields", async () => {
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: JSON.stringify({ token: DISP_TOKEN, password: DISP_PASSWORD }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.message).toBe("Super Admin created successfully");
    const created = storage.users.get(DISP_EMAIL.toLowerCase());
    expect(created?.virtualCardBalance).toBe("1000.00");
    expect(created?.isSuperAdmin).toBe(true);
    expect(created?.isAdmin).toBe(true);
    expect(created?.isApproved).toBe(true);
    expect(created?.isVerified).toBe(true);
    expect(created?.firstName).toBe("Super");
    expect(created?.lastName).toBe("Admin");
    expect(created?.email).toBe(DISP_EMAIL);
    expect(created?.password).toMatch(/^\$2[aby]?\$/);
    expect(storage.createUserCalls[0]?.virtualCardBalance).toBe("1000.00");
  });

  it("invalid setup token refused", async () => {
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: JSON.stringify({ token: "wrong-disp-token", password: DISP_PASSWORD }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).message).toBe("Invalid setup token");
  });

  it("weak password refused", async () => {
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: JSON.stringify({ token: DISP_TOKEN, password: WEAK_PASSWORD }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/Password must contain/);
  });

  it("existing super admin unchanged/no password change", async () => {
    const priorHash = "prior-hash-unchanged";
    storage.users.set(DISP_EMAIL.toLowerCase(), {
      id: "existing-sa",
      email: DISP_EMAIL,
      isSuperAdmin: true,
      isAdmin: true,
      password: priorHash,
    });
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: JSON.stringify({ token: DISP_TOKEN, password: DISP_PASSWORD }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).message).toBe("Super Admin already exists");
    expect(storage.updatePasswordCalls).toBe(0);
    expect(storage.adminUpdateCalls).toHaveLength(0);
    expect(storage.users.get(DISP_EMAIL.toLowerCase())?.password).toBe(priorHash);
  });

  it("existing non-admin upgrade sets all flags and changes hash", async () => {
    const priorHash = await bcrypt.hash("OldPass1!", 4);
    storage.users.set(DISP_EMAIL.toLowerCase(), {
      id: "existing-rider",
      email: DISP_EMAIL,
      isSuperAdmin: false,
      isAdmin: false,
      isApproved: false,
      isVerified: false,
      password: priorHash,
    });
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: JSON.stringify({ token: DISP_TOKEN, password: DISP_PASSWORD }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).message).toBe("Existing account upgraded to Super Admin");
    expect(storage.adminUpdateCalls).toEqual([
      {
        id: "existing-rider",
        isSuperAdmin: true,
        isAdmin: true,
        isApproved: true,
        isVerified: true,
      },
    ]);
    expect(storage.updatePasswordCalls).toBe(1);
    const after = storage.users.get(DISP_EMAIL.toLowerCase())!;
    expect(after.isSuperAdmin).toBe(true);
    expect(after.isAdmin).toBe(true);
    expect(after.isApproved).toBe(true);
    expect(after.isVerified).toBe(true);
    expect(after.password).not.toBe(priorHash);
    expect(await bcrypt.compare(DISP_PASSWORD, after.password)).toBe(true);
  });

  it("SUPER_ADMIN_EMAIL absent returns 500 (guard not weakened)", async () => {
    const local = memoryStorage();
    const boot = await listenProductionSetupApp({
      storage: local,
      env: { SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN } as NodeJS.ProcessEnv,
      hashRounds: 4,
    });
    try {
      const csrfRes = await fetch(`${boot.base}/admin/setup`);
      const csrf = cookieFrom(csrfRes)!;
      const res = await fetch(`${boot.base}/api/admin/setup-super-admin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `csrf_token=${csrf}`,
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ token: DISP_TOKEN, password: DISP_PASSWORD }),
      });
      expect(res.status).toBe(500);
      expect((await res.json()).message).toMatch(/SUPER_ADMIN_EMAIL is not configured/);
    } finally {
      await new Promise<void>((resolve, reject) => boot.server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("malformed body refused 400", async () => {
    const token = await csrfPair();
    const res = await fetch(`${base}/api/admin/setup-super-admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `csrf_token=${token}`,
        "X-CSRF-Token": token,
      },
      body: JSON.stringify({ token: DISP_TOKEN }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/Password is required|Required/i);
  });

  it("setup token env absent still 403 (guard not weakened)", async () => {
    const boot = await listenProductionSetupApp({
      storage: memoryStorage(),
      env: { SUPER_ADMIN_EMAIL: DISP_EMAIL } as NodeJS.ProcessEnv,
      hashRounds: 4,
    });
    try {
      const csrfRes = await fetch(`${boot.base}/admin/setup`);
      const csrf = cookieFrom(csrfRes)!;
      const res = await fetch(`${boot.base}/api/admin/setup-super-admin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `csrf_token=${csrf}`,
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ token: "anything", password: DISP_PASSWORD }),
      });
      expect(res.status).toBe(403);
      expect((await res.json()).message).toBe("Setup not available");
    } finally {
      await new Promise<void>((resolve, reject) => boot.server.close((e) => (e ? reject(e) : resolve())));
    }
  });
});

describe("generalLimiter / authLimiter presence and behaviour at setup scope", () => {
  it("authLimiter trips after failed POSTs to setup-super-admin", async () => {
    const storage = memoryStorage();
    const boot = await listenProductionSetupApp({
      storage,
      env: {
        SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
        SUPER_ADMIN_EMAIL: DISP_EMAIL,
      } as NodeJS.ProcessEnv,
      authMax: 3,
      generalMax: 1000,
    });
    try {
      const csrfRes = await fetch(`${boot.base}/admin/setup`);
      const csrf = cookieFrom(csrfRes)!;
      const post = () =>
        fetch(`${boot.base}/api/admin/setup-super-admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `csrf_token=${csrf}`,
            "X-CSRF-Token": csrf,
          },
          body: JSON.stringify({ token: "wrong-token", password: DISP_PASSWORD }),
        });
      expect((await post()).status).toBe(403);
      expect((await post()).status).toBe(403);
      expect((await post()).status).toBe(403);
      const limited = await post();
      expect(limited.status).toBe(429);
      expect((await limited.json()).message).toMatch(/Too many failed attempts/);
    } finally {
      await new Promise<void>((resolve, reject) => boot.server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it("generalLimiter trips on /api when max is exhausted at checked scope", async () => {
    const storage = memoryStorage();
    const boot = await listenProductionSetupApp({
      storage,
      env: {
        SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
        SUPER_ADMIN_EMAIL: DISP_EMAIL,
      } as NodeJS.ProcessEnv,
      generalMax: 2,
      authMax: 50,
    });
    try {
      const csrfRes = await fetch(`${boot.base}/admin/setup`);
      const csrf = cookieFrom(csrfRes)!;
      // GET /admin/setup is not under /api — generalLimiter only wraps /api.
      const ok1 = await fetch(`${boot.base}/api/admin/setup-super-admin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `csrf_token=${csrf}`,
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
      });
      expect(ok1.status).toBe(403);
      const ok2 = await fetch(`${boot.base}/api/admin/setup-super-admin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `csrf_token=${csrf}`,
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
      });
      expect(ok2.status).toBe(403);
      const limited = await fetch(`${boot.base}/api/admin/setup-super-admin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `csrf_token=${csrf}`,
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ token: "wrong", password: DISP_PASSWORD }),
      });
      expect(limited.status).toBe(429);
      expect((await limited.json()).message).toMatch(/Too many requests/);
    } finally {
      await new Promise<void>((resolve, reject) => boot.server.close((e) => (e ? reject(e) : resolve())));
    }
  });
});

describe("WO11155 mutation guards (RED if CSRF/setup defect returns)", () => {
  it("page-omits-csrf-header: setup HTML still sends X-CSRF-Token via getCsrfToken", () => {
    const html = getAdminSetupPageHtml();
    expect(html).toContain("'X-CSRF-Token': getCsrfToken() || ''");
  });

  it("exempt-setup-endpoint: setup-super-admin is not in csrfProtection isExempt paths", () => {
    const csrfSrc = readFileSync(join(ROOT, "server/csrfProtection.ts"), "utf8");
    expect(csrfSrc).not.toContain("/api/admin/setup-super-admin");
  });

  it("existing-super-admin-resets-password: already-exists path does not call updatePassword", async () => {
    const storage = memoryStorage({
      id: "sa",
      email: DISP_EMAIL,
      isSuperAdmin: true,
      password: "keep",
    });
    let body: any;
    await handleSetupSuperAdmin(
      { body: { token: DISP_TOKEN, password: DISP_PASSWORD } } as any,
      {
        status(_code: number) {
          return this;
        },
        json(payload: any) {
          body = payload;
        },
      } as any,
      {
        storage,
        env: {
          SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
          SUPER_ADMIN_EMAIL: DISP_EMAIL,
        } as NodeJS.ProcessEnv,
        hashRounds: 4,
      },
    );
    expect(body.message).toBe("Super Admin already exists");
    expect(storage.updatePasswordCalls).toBe(0);
    expect(storage.users.get(DISP_EMAIL.toLowerCase())?.password).toBe("keep");
  });

  it("hash rounds default remains 12 when deps.hashRounds omitted", async () => {
    const setupSrc = readFileSync(join(ROOT, "server/adminSetup.ts"), "utf8");
    expect(setupSrc).toContain("const hashRounds = deps.hashRounds ?? 12");
    const storage = memoryStorage();
    await handleSetupSuperAdmin(
      { body: { token: DISP_TOKEN, password: DISP_PASSWORD } } as any,
      { json() {}, status() { return this; } } as any,
      {
        storage,
        env: {
          SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
          SUPER_ADMIN_EMAIL: DISP_EMAIL,
        } as NodeJS.ProcessEnv,
        // hashRounds omitted → production default 12
      },
    );
    const hash = String(storage.createUserCalls[0]?.password ?? "");
    // bcrypt cost factor is the second $-delimited field ($2b$12$...)
    const cost = hash.split("$")[2];
    expect(cost).toBe("12");
  });

  it("creation-balance-not-1000: createUser still pins virtualCardBalance 1000.00", async () => {
    const storage = memoryStorage();
    await handleSetupSuperAdmin(
      { body: { token: DISP_TOKEN, password: DISP_PASSWORD } } as any,
      { json() {}, status() { return this; } } as any,
      {
        storage,
        env: {
          SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
          SUPER_ADMIN_EMAIL: DISP_EMAIL,
        } as NodeJS.ProcessEnv,
        hashRounds: 4,
      },
    );
    expect(storage.createUserCalls[0]?.virtualCardBalance).toBe("1000.00");
  });

  it("accept-weak-password: weak password still refused before create", async () => {
    const storage = memoryStorage();
    let status = 0;
    let body: any;
    await handleSetupSuperAdmin(
      { body: { token: DISP_TOKEN, password: WEAK_PASSWORD } } as any,
      {
        status(code: number) {
          status = code;
          return this;
        },
        json(payload: any) {
          body = payload;
        },
      } as any,
      {
        storage,
        env: {
          SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
          SUPER_ADMIN_EMAIL: DISP_EMAIL,
        } as NodeJS.ProcessEnv,
        hashRounds: 4,
      },
    );
    expect(status).toBe(400);
    expect(body.message).toMatch(/Password must contain/);
    expect(storage.createUserCalls).toHaveLength(0);
  });
});
