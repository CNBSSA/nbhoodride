import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * WO #11101 cure 5 item 2 — production must mount rate-card routes via routes.ts halves;
 * deleting these calls must RED this pin (not only the self-mounted test harness).
 */
describe("production wiring: server/routes.ts rate-card registration", () => {
  const src = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");

  it("calls registerRateCardRiderDriverRoutes on the live app", () => {
    expect(src).toMatch(
      /registerRateCardRiderDriverRoutes\s*\(\s*app\s*,\s*\{\s*storage\s*,\s*walletEnabled:\s*featureFlags\.walletEnabled\s*\}\s*,\s*isAuthenticated\s*\)/,
    );
  });

  it("calls registerRateCardAdminRoutes on the live app", () => {
    expect(src).toMatch(/registerRateCardAdminRoutes\s*\(\s*app\s*,\s*\{\s*storage\s*\}\s*,\s*isAdminOrSessionAuth\s*\)/);
  });

  it("does not inline duplicate POST /api/rides/estimate-fare handlers in routes.ts", () => {
    const estimateHandlers = src.match(/app\.post\(['"]\/api\/rides\/estimate-fare['"]/g) ?? [];
    expect(estimateHandlers.length).toBe(0);
  });
});