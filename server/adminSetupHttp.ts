/**
 * Production Super Admin setup HTTP registration.
 *
 * registerRoutes() mounts rate limiters via mountAdminSetupRateLimiters and
 * registers handlers via registerAdminSetupHttp — tests must call the same
 * exports (not a hand-remount). Limiter factories match production configs so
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

/**
 * Auth paths that share authLimiter — exact order historically mounted in
 * registerRoutes (login → … → setup-super-admin → driver/profile).
 */
export const AUTH_LIMITER_PATHS = [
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
 * Production mount of /api generalLimiter + every authLimiter path.
 * registerRoutes calls this; wiring tests must call the same export so a
 * mount-after-route reorder in production is the same defect the seam proves.
 */
export function mountAdminSetupRateLimiters(
  app: Express,
  limiters: { general: ReturnType<typeof createGeneralLimiter>; auth: ReturnType<typeof createAuthLimiter> },
): void {
  app.use("/api", limiters.general);
  for (const path of AUTH_LIMITER_PATHS) {
    app.use(path, limiters.auth);
  }
}

/**
 * Production GET /admin/setup + POST /api/admin/setup-super-admin.
 * Called from registerRoutes; wiring tests must call this same export.
 * Must be registered AFTER mountAdminSetupRateLimiters or the auth limiter
 * never sees the request (Express ends at the route handler).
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
