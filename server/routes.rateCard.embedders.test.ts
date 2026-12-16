import express, { type Request, type Response, type NextFunction } from "express";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { FARE_CAP_USD } from "@shared/fareCap";
import { WELCOME_CREDIT } from "@shared/farePolicy";
import { mergePlatformRates } from "@shared/platformRates";
import { adminPricingPreviewFare, vehiclePickerFareRuleLine } from "@shared/rateCardConsumer";
import { registerRateCardRoutes, type RateCardStorage } from "./rateCardRoutes";
import { DRIVER_RATE_CARD_CENTRALLY_SET_MESSAGE, estimateFareRoadFigures } from "./rateCardHandlers";
import { estimateFare } from "./rideWorkflowService";

/**
 * WO #11101 cure 4 item 1 — executed HTTP regressions for every rate-card route embedder (ungrouped).
 * Trial balance / s86(4) LPFF/Fidelity Fund: N/A (no ledger postings).
 */

const specimen = mergePlatformRates({
  minimumFare: 7.7,
  baseFare: 4.77,
  perMileRate: 0.9123,
  perMinuteRate: 0.3107,
  surgeAdjustment: 1.25,
  xlMultiplier: 1.55,
  suvMultiplier: 1.85,
});

const riderId = "rider-specimen";
const driverId = "driver-specimen";
const adminId = "admin-specimen";

function mockStorage(): RateCardStorage {
  return {
    getPlatformRates: vi.fn().mockResolvedValue(specimen),
    getPlatformRateCard: vi.fn().mockResolvedValue({ id: "platform" }),
    upsertPlatformRateCard: vi.fn().mockImplementation(async (patch) => ({ id: "platform", ...patch })),
    logAdminAction: vi.fn().mockResolvedValue(undefined),
    getRide: vi.fn(),
    getUser: vi.fn(),
  };
}

function authedSession(userId: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    (req as any).session = { userId };
    next();
  };
}

function adminSession(user: { id: string; isAdmin?: boolean; isSuperAdmin?: boolean }) {
  return (req: Request, _res: Response, next: NextFunction) => {
    (req as any).session = { userId: user.id };
    (req as any).adminUser = { id: user.id, isAdmin: true, isSuperAdmin: user.isSuperAdmin };
    next();
  };
}

function rateCardApp(storage: RateCardStorage, sessionUser = riderId) {
  const app = express();
  app.use(express.json());
  registerRateCardRoutes(app, { storage, walletEnabled: false }, {
    isAuthenticated: authedSession(sessionUser),
    isAdminOrSessionAuth: adminSession({ id: adminId, isAdmin: true }),
  });
  return app;
}

async function http(
  app: express.Express,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
    return { status: res.status, json };
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

describe("embedder: POST /api/rides/estimate-fare (server/routes.ts via rateCardRoutes)", () => {
  it("quotes through live storage rates and promo count", async () => {
    const storage = mockStorage();
    (storage.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({ promoRidesRemaining: 2 });
    const app = rateCardApp(storage);
    const pickup = { lat: 38.98, lng: -76.84 };
    const destination = { lat: 38.9, lng: -76.95 };
    const { distanceMiles, durationMinutes } = estimateFareRoadFigures(pickup, destination);
    const res = await http(app, "POST", "/api/rides/estimate-fare", {
      pickupLocation: pickup,
      destinationLocation: destination,
    });
    expect(res.status).toBe(200);
    const expected = estimateFare(distanceMiles, durationMinutes, {
      rates: specimen,
      vehicleType: "standard",
      promoRidesRemaining: 2,
    });
    expect(res.json.total).toBe(expected.total);
    expect(res.json.promoDiscount).toBe(WELCOME_CREDIT);
    expect(res.json.totalAfterDiscounts).toBe(expected.totalAfterDiscounts);
  });
});

describe("embedder: POST /api/rides/calculate-fare", () => {
  it("returns buildCalculateFareResponse totals from mounted route", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage);
    const res = await http(app, "POST", "/api/rides/calculate-fare", {
      distance: 6.2,
      duration: 18,
      vehicleType: "standard",
    });
    expect(res.status).toBe(200);
    const direct = estimateFare(6.2, 18, { rates: specimen, vehicleType: "standard" });
    expect(res.json.total).toBe(direct.total);
    expect(res.json.total).toBe(17.27);
  });
});

describe("embedder: GET /api/rides/:rideId/receipt", () => {
  it("builds receipt from storage ride + platform rates", async () => {
    const storage = mockStorage();
    (storage.getRide as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "ride-r1",
      riderId,
      driverId,
      status: "completed",
      estimatedFare: "17.27",
      actualFare: "17.27",
      paymentMethod: "card",
      paymentStatus: "paid_card",
      distance: "6.2",
      duration: 18,
      promoDiscountApplied: "0",
      tipAmount: "0",
      pickupLocation: { address: "A" },
      destinationLocation: { address: "B" },
      completedAt: new Date().toISOString(),
    });
    (storage.getUser as ReturnType<typeof vi.fn>).mockImplementation(async (id: string) => {
      if (id === riderId) return { id: riderId };
      if (id === driverId) return { id: driverId, firstName: "Alex", lastName: "Driver" };
      return undefined;
    });
    const app = rateCardApp(storage);
    const res = await http(app, "GET", "/api/rides/ride-r1/receipt");
    expect(res.status).toBe(200);
    expect(res.json.totalCharged).toBe(17.27);
    expect(res.json.baseFare).toBe(4.77);
  });
});

describe("embedder: GET /api/fares/rates", () => {
  it("returns vehicleRule and live figures", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage);
    const res = await http(app, "GET", "/api/fares/rates");
    expect(res.status).toBe(200);
    expect(res.json.vehicleRule).toContain("1.55×");
    expect(res.json.vehicleRule).toContain("1.85×");
    expect(res.json.baseFare).toBe(specimen.baseFare);
  });
});

describe("embedder: GET /api/driver/rate-card", () => {
  it("formats centrally set platform rates for the signed-in driver", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage, driverId);
    const res = await http(app, "GET", "/api/driver/rate-card");
    expect(res.status).toBe(200);
    expect(res.json.driverId).toBe(driverId);
    expect(res.json.perMileRate).toBe("0.9123");
    expect(res.json.centrallySet).toBe(true);
  });
});

describe("embedder: PUT /api/driver/rate-card", () => {
  it("returns 403 because fares are centrally set", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage, driverId);
    const res = await http(app, "PUT", "/api/driver/rate-card", { baseFare: "9" });
    expect(res.status).toBe(403);
    expect(res.json.message).toBe(DRIVER_RATE_CARD_CENTRALLY_SET_MESSAGE);
  });
});

describe("embedder: GET /api/driver/:driverId/rate-card", () => {
  it("public lookup uses central figures", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage);
    const res = await http(app, "GET", "/api/driver/public-driver-1/rate-card");
    expect(res.status).toBe(200);
    expect(res.json.driverId).toBe("public-driver-1");
    expect(res.json.baseFare).toBe(specimen.baseFare.toFixed(2));
    expect(res.json.centrallySet).toBe(true);
  });
});

describe("embedder: GET /api/admin/rate-card", () => {
  it("returns card row with merged rates from storage", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage);
    const res = await http(app, "GET", "/api/admin/rate-card");
    expect(res.status).toBe(200);
    expect(res.json.card.id).toBe("platform");
    expect(res.json.rates.surgeAdjustment).toBe(1.25);
    expect(res.json.rates.xlMultiplier).toBe(1.55);
  });
});

describe("embedder: PUT /api/admin/rate-card", () => {
  it("rejects minimumFare above FARE_CAP_USD", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage);
    const res = await http(app, "PUT", "/api/admin/rate-card", {
      minimumFare: String(FARE_CAP_USD + 0.01),
    });
    expect(res.status).toBe(400);
    expect(res.json.message).toContain(String(FARE_CAP_USD));
  });

  it("accepts surge adjustment within bounds and persists via storage", async () => {
    const storage = mockStorage();
    const app = rateCardApp(storage);
    const res = await http(app, "PUT", "/api/admin/rate-card", { surgeAdjustment: "2.00" });
    expect(res.status).toBe(200);
    expect(storage.upsertPlatformRateCard).toHaveBeenCalled();
    expect(storage.logAdminAction).toHaveBeenCalled();
  });
});

describe("embedder: client/src/components/VehicleTypePicker.tsx (/api/fares/rates)", () => {
  it("uses vehiclePickerFareRuleLine on API payload", () => {
    const body = { ...specimen, vehicleRule: "XL 1.55× · SUV 1.85×" };
    expect(vehiclePickerFareRuleLine(body)).toContain("1.55×");
    expect(vehiclePickerFareRuleLine({ xlMultiplier: 1.55, suvMultiplier: 1.85 })).toContain("1.55×");
  });
});

describe("embedder: POST /api/rides/calculate-fare validation before DB", () => {
  it("returns 400 on missing distance even when getPlatformRates throws", async () => {
    const storage = mockStorage();
    (storage.getPlatformRates as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("db down"));
    const app = rateCardApp(storage);
    const res = await http(app, "POST", "/api/rides/calculate-fare", { duration: 10 });
    expect(res.status).toBe(400);
    expect(res.json.message).toBe("Distance and duration required");
    expect(storage.getPlatformRates).not.toHaveBeenCalled();
  });
});

describe("embedder: POST /api/rides/estimate-fare validation before DB", () => {
  it("returns 400 on missing destination even when getPlatformRates throws", async () => {
    const storage = mockStorage();
    (storage.getPlatformRates as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("db down"));
    const app = rateCardApp(storage);
    const res = await http(app, "POST", "/api/rides/estimate-fare", {
      pickupLocation: { lat: 38.9, lng: -76.9 },
    });
    expect(res.status).toBe(400);
    expect(storage.getPlatformRates).not.toHaveBeenCalled();
  });
});

describe("embedder: client/src/components/ActiveRideCard.tsx (/api/fares/rates)", () => {
  it("renders rate footnote through activeRideRateFootnote (live cap from FARE_CAP_USD)", async () => {
    const fs = await import("node:fs/promises");
    const src = await fs.readFile(new URL("../client/src/components/ActiveRideCard.tsx", import.meta.url), "utf8");
    expect(src).toContain("activeRideRateFootnote(fareRates)");
    expect(src).not.toMatch(/\$100 max/);
    const { activeRideRateFootnote } = await import("@shared/rateCardConsumer");
    const { FARE_CAP_USD } = await import("@shared/fareCap");
    expect(activeRideRateFootnote({ baseFare: 4, perMinuteRate: 0.3, perMileRate: 0.9, minimumFare: 7.65 })).toContain(
      `$${FARE_CAP_USD} max`,
    );
  });
});

describe("embedder: client/src/pages/RiderDashboard.tsx driver cards", () => {
  it("riderDashboardDriverCardFareBand uses live card figures and cap", async () => {
    const { riderDashboardDriverCardFareBand } = await import("@shared/rateCardConsumer");
    const { FARE_CAP_USD } = await import("@shared/fareCap");
    const band = riderDashboardDriverCardFareBand(3, {
      baseFare: 4.77,
      perMinuteRate: 0.31,
      perMileRate: 0.91,
      minimumFare: 7.7,
      surgeAdjustment: 1.25,
    });
    expect(band).toMatch(/^\$/);
    expect(band).not.toContain("4.00");
    expect(FARE_CAP_USD).toBe(100);
  });
});

describe("embedder: client/src/components/RideReceiptModal.tsx", () => {
  it("loads itemized receipt from GET /api/rides/:rideId/receipt only (no client fare math)", async () => {
    const src = await import("node:fs/promises").then((fs) =>
      fs.readFile(new URL("../client/src/components/RideReceiptModal.tsx", import.meta.url), "utf8"),
    );
    expect(src).toContain("/api/rides/${rideId}/receipt");
    expect(src).not.toContain("calculate-fare");
    expect(src).not.toContain("estimateFare(");
  });
});

describe("embedder: client calculate-fare consumers (JoinScheduleModal, RideBookingModal, MultiStopBookingSheet, ScheduleRideModal, SharedScheduleSheet)", () => {
  it("each component calls POST /api/rides/calculate-fare", async () => {
    const fs = await import("node:fs/promises");
    const paths = [
      "../client/src/components/JoinScheduleModal.tsx",
      "../client/src/components/RideBookingModal.tsx",
      "../client/src/components/MultiStopBookingSheet.tsx",
      "../client/src/components/ScheduleRideModal.tsx",
      "../client/src/components/SharedScheduleSheet.tsx",
    ];
    for (const rel of paths) {
      const src = await fs.readFile(new URL(rel, import.meta.url), "utf8");
      expect(src, rel).toMatch(/\/api\/rides\/calculate-fare/);
    }
  });
});

describe("embedder: client/src/pages/AdminDashboard.tsx PricingPanel", () => {
  it("preview matches admin GET rates specimen on a 5 mi / 15 min example", () => {
    const form = {
      baseFare: String(specimen.baseFare),
      perMileRate: String(specimen.perMileRate),
      perMinuteRate: String(specimen.perMinuteRate),
      minimumFare: String(specimen.minimumFare),
      surgeAdjustment: String(specimen.surgeAdjustment),
      xlMultiplier: String(specimen.xlMultiplier),
      suvMultiplier: String(specimen.suvMultiplier),
    };
    const preview = adminPricingPreviewFare(form);
    const raw = specimen.baseFare + specimen.perMileRate * 5 + specimen.perMinuteRate * 15 + specimen.surgeAdjustment;
    expect(preview).toBe(Math.max(raw, specimen.minimumFare).toFixed(2));
  });
});