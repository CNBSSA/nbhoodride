/**
 * POST /api/admin/setup-super-admin — create or upgrade the configured
 * SUPER_ADMIN_EMAIL account. Injected storage/env keep the production guards
 * testable on a disposable seam without live credentials.
 *
 * Guards (must not weaken): setup token env required, invalid token 403,
 * password complexity, SUPER_ADMIN_EMAIL required, existing super admin
 * returns already-exists with NO password change.
 */
import type { Request, Response } from "express";
import { z } from "zod";
import bcrypt from "bcrypt";
import { validatePasswordComplexity } from "./passwordPolicy";

export type SetupStorage = {
  getUserByEmail(email: string): Promise<any | undefined>;
  adminUpdateUser(
    id: string,
    updates: Partial<{
      isAdmin: boolean;
      isSuperAdmin: boolean;
      isApproved: boolean;
      isVerified: boolean;
    }>,
  ): Promise<any>;
  updatePassword(id: string, hashedPassword: string): Promise<void>;
  createUser(user: Record<string, unknown>): Promise<any>;
};

export async function handleSetupSuperAdmin(
  req: Request,
  res: Response,
  deps: { storage: SetupStorage; env?: NodeJS.ProcessEnv; hashRounds?: number },
): Promise<void> {
  try {
    const env = deps.env ?? process.env;
    const storage = deps.storage;
    const hashRounds = deps.hashRounds ?? 12;

    const setupToken = env.SUPER_ADMIN_SETUP_TOKEN;
    if (!setupToken) {
      res.status(403).json({ message: "Setup not available" });
      return;
    }

    const setupSchema = z.object({
      token: z.string().min(1),
      password: z.string({ error: (issue) => (issue.input === undefined ? "Password is required" : undefined) }).min(1, "Password is required"), // missing reads the same (zod 4, as the sign-up phone field in #493)
    });
    const { token, password } = setupSchema.parse(req.body);

    if (token !== setupToken) {
      res.status(403).json({ message: "Invalid setup token" });
      return;
    }

    const { valid: pwValid, feedback: pwFeedback } = validatePasswordComplexity(password);
    if (!pwValid) {
      res.status(400).json({ message: `Password must contain: ${pwFeedback.join(", ")}.` });
      return;
    }

    const superAdminEmail = env.SUPER_ADMIN_EMAIL;
    if (!superAdminEmail) {
      res.status(500).json({
        message: "Super admin setup not available: SUPER_ADMIN_EMAIL is not configured. Set it in Railway → Variables.",
      });
      return;
    }
    const existing = await storage.getUserByEmail(superAdminEmail);
    if (existing) {
      if (!existing.isSuperAdmin) {
        const hashedPassword = await bcrypt.hash(password, hashRounds);
        await storage.adminUpdateUser(existing.id, {
          isSuperAdmin: true,
          isAdmin: true,
          isApproved: true,
          isVerified: true,
        });
        await storage.updatePassword(existing.id, hashedPassword);
        res.json({ message: "Existing account upgraded to Super Admin" });
        return;
      }
      res.json({ message: "Super Admin already exists" });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, hashRounds);
    await storage.createUser({
      email: superAdminEmail,
      password: hashedPassword,
      firstName: "Super",
      lastName: "Admin",
      isSuperAdmin: true,
      isAdmin: true,
      isApproved: true,
      isVerified: true,
      virtualCardBalance: "1000.00",
    });
    res.json({ message: "Super Admin created successfully" });
  } catch (error: any) {
    console.error("Setup error:", error);
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: error.issues[0].message });
      return;
    }
    res.status(500).json({ message: "Setup failed" });
  }
}
