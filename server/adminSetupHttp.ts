/**
 * Production Super Admin setup HTTP registration.
 *
 * registerRoutes() mounts this — tests must call the same function, not a
 * hand-remount of handlers. Rate-limiter factories match routes.ts so
 * generalLimiter / authLimiter behaviour is exercised against real mounts.
 */
import type { Express, Request, Response } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { getAdminSetupPageHtml } from "./adminSetupPage";
import { handleSetupSuperAdmin, type SetupStorage } from "./adminSetup";

export type AdminSetupHttpDeps = {
  storage: SetupStorage;
  env?: NodeJS.ProcessEnv;
  hashRounds?: number;
};

/** Same generalLimiter config as registerRoutes (GENERAL_RATE_LIMIT_MAX override). */
export function createGeneralLimiter(max?: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: max ?? (Number(process.env.GENERAL_RATE_LIMIT_MAX) || 2000),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: any) =>
      req.session?.userId || req.session?.testUserId || req.user?.claims?.sub || ipKeyGenerator(req.ip),
    message: { message: "Too many requests, please try again later." },
  });
}

/** Same authLimiter config as registerRoutes (failed attempts only). */
export function createAuthLimiter(max?: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: max ?? 50,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many failed attempts from this network. Please wait a few minutes and try again." },
  });
}

/**
 * Mount the /api general limiter and the setup-super-admin auth limiter —
 * the same two mounts registerRoutes applies for this path.
 */
export function mountAdminSetupRateLimiters(
  app: Express,
  limiters: { general: ReturnType<typeof createGeneralLimiter>; auth: ReturnType<typeof createAuthLimiter> },
): void {
  app.use("/api", limiters.general);
  app.use("/api/admin/setup-super-admin", limiters.auth);
}

/**
 * Production GET /admin/setup + POST /api/admin/setup-super-admin.
 * Called from registerRoutes; wiring tests must call this same export.
 */
export function registerAdminSetupHttp(app: Express, deps: AdminSetupHttpDeps): void {
  app.get("/admin/setup", (_req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/html");
    res.send(getAdminSetupPageHtml());
  });

  app.post("/api/admin/setup-super-admin", async (req: Request, res: Response) => {
    await handleSetupSuperAdmin(req, res, deps);
  });
}
