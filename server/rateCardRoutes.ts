import type { Express, Request, Response, NextFunction } from "express";
import type { PlatformRates } from "@shared/platformRates";
import type { PlatformRateCard, Ride, User } from "@shared/schema";
import {
  adminRateCardPatchFromFields,
  buildAdminRateCardJson,
  buildCalculateFareHandlerResponse,
  buildDriverRateCardJson,
  buildEstimateFareResponse,
  buildFaresRatesJson,
  buildPublicDriverRateCardJson,
  buildRideReceiptJson,
  driverRateCardPutResponse,
  parseAdminRateCardBody,
  validateAdminRateCardFields,
  validateCalculateFareRequestBody,
  validateEstimateFareRequestBody,
} from "./rateCardHandlers";

export type RateCardStorage = {
  getPlatformRates(): Promise<PlatformRates>;
  getPlatformRateCard(): Promise<PlatformRateCard | undefined>;
  upsertPlatformRateCard(
    data: Partial<PlatformRateCard>,
    updatedBy?: string,
  ): Promise<PlatformRateCard>;
  logAdminAction(
    adminId: string,
    action: string,
    targetType: string,
    targetId: string,
    details: unknown,
  ): Promise<void>;
  getRide(rideId: string): Promise<Ride | undefined>;
  getUser(userId: string): Promise<User | undefined>;
};

type AuthedRequest = Request & {
  session?: { userId?: string; testUserId?: string };
  user?: { claims?: { sub?: string } };
  adminUser?: User;
};

export type RateCardRouteDeps = {
  storage: RateCardStorage;
  walletEnabled: boolean;
};

function sessionUserId(req: AuthedRequest) {
  return req.session?.userId || req.session?.testUserId || req.user?.claims?.sub;
}

export function registerRateCardRiderDriverRoutes(
  app: Express,
  deps: RateCardRouteDeps,
  isAuthenticated: (req: Request, res: Response, next: NextFunction) => void,
) {
  const { storage, walletEnabled } = deps;

  app.get("/api/fares/rates", isAuthenticated, async (_req, res) => {
    try {
      const rates = await storage.getPlatformRates();
      res.json(buildFaresRatesJson(rates));
    } catch {
      res.status(500).json({ message: "Failed to load fare rates" });
    }
  });

  app.post("/api/rides/calculate-fare", isAuthenticated, async (req: AuthedRequest, res) => {
    try {
      const bodyError = validateCalculateFareRequestBody(req.body);
      if (bodyError) return res.status(bodyError.status).json(bodyError.body);
      const userId = sessionUserId(req);
      const rates = await storage.getPlatformRates();
      let promoRidesRemaining = 0;
      if (userId) {
        try {
          const rider = await storage.getUser(userId);
          promoRidesRemaining = rider?.promoRidesRemaining ?? 0;
        } catch {
          /* non-critical */
        }
      }
      const result = buildCalculateFareHandlerResponse(req.body, rates, promoRidesRemaining);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("Error calculating fare:", error);
      res.status(500).json({ message: "Failed to calculate fare" });
    }
  });

  app.get("/api/driver/rate-card", isAuthenticated, async (req: AuthedRequest, res) => {
    try {
      const userId = sessionUserId(req);
      const rates = await storage.getPlatformRates();
      res.json(buildDriverRateCardJson(userId!, rates));
    } catch (error) {
      console.error("Error fetching rate card:", error);
      res.status(500).json({ message: "Failed to fetch rate card" });
    }
  });

  app.put("/api/driver/rate-card", isAuthenticated, (_req, res) => {
    const result = driverRateCardPutResponse();
    res.status(result.status).json(result.body);
  });

  app.get("/api/driver/:driverId/rate-card", async (req, res) => {
    try {
      const { driverId } = req.params;
      const rates = await storage.getPlatformRates();
      res.json(buildPublicDriverRateCardJson(driverId, rates));
    } catch (error) {
      console.error("Error fetching rate card:", error);
      res.status(500).json({ message: "Failed to fetch rate card" });
    }
  });

  app.post("/api/rides/estimate-fare", isAuthenticated, async (req: AuthedRequest, res) => {
    try {
      const bodyError = validateEstimateFareRequestBody(req.body);
      if (bodyError) return res.status(bodyError.status).json(bodyError.body);
      const userId = sessionUserId(req);
      const rates = await storage.getPlatformRates();
      const rider = await storage.getUser(userId!);
      const promoRidesRemaining = rider?.promoRidesRemaining ?? 0;
      const result = buildEstimateFareResponse(req.body, rates, promoRidesRemaining);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("Error estimating fare:", error);
      res.status(500).json({ message: "Failed to estimate fare" });
    }
  });

  app.get("/api/rides/:rideId/receipt", isAuthenticated, async (req: AuthedRequest, res) => {
    try {
      const userId = sessionUserId(req);
      const { rideId } = req.params;
      const ride = await storage.getRide(rideId);
      if (!ride) return res.status(404).json({ message: "Ride not found" });
      const user = await storage.getUser(userId!);
      const isParticipant = ride.riderId === userId || ride.driverId === userId;
      const isAdmin = user?.isAdmin || user?.isSuperAdmin;
      if (!isParticipant && !isAdmin) {
        return res.status(403).json({ message: "Not authorized to view this receipt" });
      }
      if (ride.status !== "completed") {
        return res.status(400).json({ message: "Receipt is only available for completed rides" });
      }
      const driverUser = ride.driverId ? await storage.getUser(ride.driverId) : null;
      const driverName = driverUser
        ? `${driverUser.firstName || ""} ${driverUser.lastName?.[0] || ""}.`.trim()
        : "Your driver";
      const receipt = buildRideReceiptJson(
        ride,
        driverName,
        await storage.getPlatformRates(),
        walletEnabled,
      );
      res.json(receipt);
    } catch (error) {
      console.error("Error fetching ride receipt:", error);
      res.status(500).json({ message: "Failed to fetch receipt" });
    }
  });

}

export function registerRateCardAdminRoutes(
  app: Express,
  deps: Pick<RateCardRouteDeps, "storage">,
  isAdminOrSessionAuth: (req: Request, res: Response, next: NextFunction) => void,
) {
  const { storage } = deps;

  app.get("/api/admin/rate-card", isAdminOrSessionAuth, async (_req, res) => {
    try {
      const card = await storage.getPlatformRateCard();
      const rates = await storage.getPlatformRates();
      res.json(buildAdminRateCardJson(card, rates));
    } catch (error) {
      console.error("Error fetching platform rate:", error);
      res.status(500).json({ message: "Failed to fetch platform rate" });
    }
  });

  app.put("/api/admin/rate-card", isAdminOrSessionAuth, async (req: AuthedRequest, res) => {
    try {
      const fields = parseAdminRateCardBody(req.body);
      const validationError = validateAdminRateCardFields(fields);
      if (validationError) {
        return res.status(400).json({ message: validationError });
      }
      const patch = adminRateCardPatchFromFields(fields);
      const card = await storage.upsertPlatformRateCard(patch, req.adminUser!.id);
      await storage.logAdminAction(req.adminUser!.id, "update_platform_rate", "platform_rate_card", card.id, patch);
      res.json({ card, rates: await storage.getPlatformRates() });
    } catch (error) {
      console.error("Error updating platform rate:", error);
      res.status(500).json({ message: "Failed to update platform rate" });
    }
  });
}

/** Test harness: full rate-card surface (production mounts rider + admin halves separately). */
export function registerRateCardRoutes(
  app: Express,
  deps: RateCardRouteDeps,
  guards: {
    isAuthenticated: (req: Request, res: Response, next: NextFunction) => void;
    isAdminOrSessionAuth: (req: Request, res: Response, next: NextFunction) => void;
  },
) {
  registerRateCardRiderDriverRoutes(app, deps, guards.isAuthenticated);
  registerRateCardAdminRoutes(app, deps, guards.isAdminOrSessionAuth);
}