/**
 * Regression net for csrfMiddleware / isExempt / csrfTokenEndpoint.
 * Behaviour executed against a real Express app — not string pins alone.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import { AddressInfo } from "net";
import { csrfMiddleware, csrfTokenEndpoint } from "./csrfProtection";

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

  it("named exemptions unchanged: health and health/ready", async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/health/ready`)).status).toBe(200);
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
