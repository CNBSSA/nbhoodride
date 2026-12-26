import express from "express";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { PUBLIC_RATE_CARD_TABLE_TESTID } from "@shared/publicRateCard";
import { DEFAULT_PLATFORM_RATES } from "@shared/platformRates";

const { mockGetPlatformRates } = vi.hoisted(() => ({
  mockGetPlatformRates: vi.fn(),
}));
vi.mock("./storage", () => ({
  storage: {
    getPlatformRates: mockGetPlatformRates,
  },
}));

import { PUBLIC_RATE_CARD_CACHE_CONTROL, registerPublicPages } from "./publicPages";

async function fetchAbout(app: express.Express, path: string) {
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { Accept: "text/html" },
    });
    const body = await res.text();
    return { status: res.status, headers: res.headers, body };
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

function publicApp() {
  const app = express();
  registerPublicPages(app);
  return app;
}

describe("serveAbout route /about", () => {
  beforeEach(() => {
    mockGetPlatformRates.mockReset();
    mockGetPlatformRates.mockResolvedValue(DEFAULT_PLATFORM_RATES);
  });

  it("returns cache-control no-cache must-revalidate and live table", async () => {
    mockGetPlatformRates.mockResolvedValue({
      ...DEFAULT_PLATFORM_RATES,
      baseFare: 4.77,
    });
    const res = await fetchAbout(publicApp(), "/about");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(PUBLIC_RATE_CARD_CACHE_CONTROL);
    expect(res.body).toContain(PUBLIC_RATE_CARD_TABLE_TESTID);
    expect(res.body).toContain("$4.77");
  });
});

describe("serveAbout route /business", () => {
  beforeEach(() => {
    mockGetPlatformRates.mockReset();
    mockGetPlatformRates.mockResolvedValue(DEFAULT_PLATFORM_RATES);
  });

  it("returns cache-control no-cache must-revalidate and live table", async () => {
    mockGetPlatformRates.mockResolvedValue({
      ...DEFAULT_PLATFORM_RATES,
      perMileRate: 0.9123,
    });
    const res = await fetchAbout(publicApp(), "/business");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(PUBLIC_RATE_CARD_CACHE_CONTROL);
    expect(res.body).toContain("$0.9123");
  });
});

describe("serveAbout route / (signed-out visitor)", () => {
  beforeEach(() => {
    mockGetPlatformRates.mockReset();
    mockGetPlatformRates.mockResolvedValue(DEFAULT_PLATFORM_RATES);
  });

  it("returns business HTML with cache-control and rate card for bare /", async () => {
    mockGetPlatformRates.mockResolvedValue(DEFAULT_PLATFORM_RATES);
    const res = await fetchAbout(publicApp(), "/");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(PUBLIC_RATE_CARD_CACHE_CONTROL);
    expect(res.body).toContain(PUBLIC_RATE_CARD_TABLE_TESTID);
    expect(res.body).not.toContain('id="root"');
  });

  it("omits fare table when getPlatformRates throws", async () => {
    mockGetPlatformRates.mockRejectedValueOnce(new Error("db down"));
    const res = await fetchAbout(publicApp(), "/about");
    expect(res.status).toBe(200);
    expect(res.body).not.toContain("These are the live figures");
    expect(res.body).toContain("What we do");
    expect(res.body).not.toContain("1.5×");
    expect(res.body).not.toContain("$4.00");
  });
});