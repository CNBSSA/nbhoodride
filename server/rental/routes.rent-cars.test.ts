import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";

const { listAvailableCarsMock } = vi.hoisted(() => {
  process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://127.0.0.1:5432/pgride_test";
  return { listAvailableCarsMock: vi.fn() };
});

vi.mock("../featureFlags", () => ({
  featureFlags: { rentalEnabled: true },
}));

vi.mock("./cars", () => ({
  RentalError: class RentalError extends Error {
    status: number;
    problems?: unknown;
    constructor(message: string, status = 500, problems?: unknown) {
      super(message);
      this.status = status;
      this.problems = problems;
    }
  },
  listAvailableCars: (...args: unknown[]) => listAvailableCarsMock(...args),
  createFleetCar: vi.fn(),
  listAllCars: vi.fn(),
  updateFleetCar: vi.fn(),
}));

import { registerRentalRoutes } from "./routes";
import { featureFlags } from "../featureFlags";

describe("GET /api/rent/cars (routes.ts:64-65)", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    registerRentalRoutes(app, {
      isAuthenticated: (_req, _res, next) => next(),
      isAdminOrSessionAuth: (_req, _res, next) => next(),
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  beforeEach(() => {
    listAvailableCarsMock.mockReset();
    featureFlags.rentalEnabled = true;
  });

  it("returns listAvailableCars rows for the browse window query", async () => {
    const window = {
      startsAt: new Date("2026-12-11T10:00:00.000Z"),
      endsAt: new Date("2026-12-12T10:00:00.000Z"),
    };
    listAvailableCarsMock.mockResolvedValueOnce([
      {
        id: "api-listed",
        bookedForWindow: true,
        dailyPrice: "40.00",
        deposit: "200.00",
      },
    ]);
    const res = await fetch(
      `${baseUrl}/api/rent/cars?from=${encodeURIComponent(window.startsAt.toISOString())}&to=${encodeURIComponent(window.endsAt.toISOString())}`,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0].id).toBe("api-listed");
    expect(body[0].bookedForWindow).toBe(true);
    expect(body[0].dailyPrice).toBe("40.00");
    expect(body[0].deposit).toBe("200.00");
    expect(listAvailableCarsMock).toHaveBeenCalledWith(window);
  });

  it("answers 404 when RENTAL_ENABLED gate is off", async () => {
    featureFlags.rentalEnabled = false;
    const res = await fetch(`${baseUrl}/api/rent/cars`);
    expect(res.status).toBe(404);
    expect(listAvailableCarsMock).not.toHaveBeenCalled();
  });
});