/**
 * WO #11155 — Super Admin Setup CSRF.
 * Disposable seam only: fictitious token/email/password, in-memory storage.
 * No real credentials. virtualCardBalance creation pin stays "1000.00".
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import { AddressInfo } from "net";
import { csrfMiddleware } from "./csrfProtection";
import { getAdminSetupPageHtml } from "./adminSetupPage";
import { handleSetupSuperAdmin, type SetupStorage } from "./adminSetup";
import { Script, createContext } from "node:vm";

const DISP_TOKEN = "disp-setup-token-wo11155";
const DISP_EMAIL = "wo11155-super@example.test";
const DISP_PASSWORD = "DispPass1!";
const WEAK_PASSWORD = "short";

function cookieFrom(res: Response): string | undefined {
  const set = (res.headers as any).getSetCookie?.() as string[] | undefined;
  const list = set ?? [];
  const raw = list.find((c) => c.startsWith("csrf_token="));
  return raw?.split(";")[0].slice("csrf_token=".length);
}

function memoryStorage(seed?: any): SetupStorage & { users: Map<string, any>; updatePasswordCalls: number } {
  const users = new Map<string, any>();
  if (seed) users.set(String(seed.email).toLowerCase(), { ...seed });
  const api: SetupStorage & { users: Map<string, any>; updatePasswordCalls: number } = {
    users,
    updatePasswordCalls: 0,
    async getUserByEmail(email) {
      return users.get(email.toLowerCase());
    },
    async adminUpdateUser(id, updates) {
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
      const row = { id: "disp-created", ...user };
      users.set(String(user.email).toLowerCase(), row);
      return row;
    },
  };
  return api;
}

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

describe("POST /api/admin/setup-super-admin with CSRF + disposable seam", () => {
  let server: Server;
  let base = "";
  let storage = memoryStorage();

  beforeAll(async () => {
    storage = memoryStorage();
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use(csrfMiddleware);
    app.get("/admin/setup", (_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.send(getAdminSetupPageHtml());
    });
    app.post("/api/admin/setup-super-admin", async (req, res) => {
      await handleSetupSuperAdmin(req, res, {
        storage,
        env: {
          SUPER_ADMIN_SETUP_TOKEN: DISP_TOKEN,
          SUPER_ADMIN_EMAIL: DISP_EMAIL,
        } as NodeJS.ProcessEnv,
        hashRounds: 4,
      });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  async function csrfPair() {
    const boot = await fetch(`${base}/admin/setup`);
    const token = cookieFrom(boot)!;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    return token;
  }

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

  it("wrong CSRF refused", async () => {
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

  it("correct CSRF+valid fictitious setup token succeeds in disposable seam", async () => {
    storage.users.clear();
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
    storage.users.clear();
    storage.updatePasswordCalls = 0;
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
    expect(storage.users.get(DISP_EMAIL.toLowerCase())?.password).toBe(priorHash);
  });

  it("setup token env absent still 403 (guard not weakened)", async () => {
    const app2 = express();
    app2.use(express.json());
    app2.use(csrfMiddleware);
    app2.get("/ping", (_req, res) => res.json({ ok: true }));
    app2.post("/api/admin/setup-super-admin", async (req, res) => {
      await handleSetupSuperAdmin(req, res, {
        storage: memoryStorage(),
        env: { SUPER_ADMIN_EMAIL: DISP_EMAIL } as NodeJS.ProcessEnv,
        hashRounds: 4,
      });
    });
    const s2 = await new Promise<Server>((resolve) => {
      const srv = app2.listen(0, "127.0.0.1", () => resolve(srv));
    });
    try {
      const b2 = `http://127.0.0.1:${(s2.address() as AddressInfo).port}`;
      const boot = await fetch(`${b2}/ping`);
      const csrf = cookieFrom(boot)!;
      const res = await fetch(`${b2}/api/admin/setup-super-admin`, {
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
      await new Promise<void>((resolve, reject) => s2.close((e) => (e ? reject(e) : resolve())));
    }
  });
});
