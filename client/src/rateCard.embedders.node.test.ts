import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergePlatformRates } from "@shared/platformRates";
import { activeRideRateFootnote, riderDashboardDriverCardFareBand } from "@shared/rateCardConsumer";
import { FARE_CAP_USD } from "@shared/fareCap";
import { estimateFare } from "../../server/rideWorkflowService";

const specimen = mergePlatformRates({
  minimumFare: 7.7,
  baseFare: 4.77,
  perMileRate: 0.9123,
  perMinuteRate: 0.3107,
  surgeAdjustment: 1.25,
});

function readClient(rel: string) {
  return readFileSync(new URL(rel, import.meta.url), "utf8");
}

describe("embedder: client/src/components/JoinScheduleModal.tsx", () => {
  const src = readClient("./components/JoinScheduleModal.tsx");
  it("calls POST /api/rides/calculate-fare through quoteFromServer", () => {
    expect(src).toContain('apiRequest("POST", "/api/rides/calculate-fare"');
  });
  it("quoteFromServer path matches estimateFare specimen total", () => {
    expect(estimateFare(6.2, 18, { rates: specimen, vehicleType: "standard" }).total).toBe(17.27);
  });
});

describe("embedder: client/src/components/RideBookingModal.tsx", () => {
  const src = readClient("./components/RideBookingModal.tsx");
  it("calls POST /api/rides/calculate-fare through apiRequest", () => {
    expect(src).toContain("apiRequest('POST', '/api/rides/calculate-fare', {");
  });
  it("does not price rides with a local estimateFare tariff", () => {
    expect(src).not.toMatch(/function estimateFare\(/);
    expect(src).not.toContain("4.00 + 0.29");
  });
});

describe("embedder: client/src/components/MultiStopBookingSheet.tsx", () => {
  const src = readClient("./components/MultiStopBookingSheet.tsx");
  it("calls POST /api/rides/calculate-fare through apiRequest", () => {
    expect(src).toContain('apiRequest("POST", "/api/rides/calculate-fare", { distance, duration });');
  });
});

describe("embedder: client/src/components/ScheduleRideModal.tsx", () => {
  const src = readClient("./components/ScheduleRideModal.tsx");
  it("calls POST /api/rides/calculate-fare through apiRequest", () => {
    expect(src).toContain("apiRequest('POST', '/api/rides/calculate-fare', { distance, duration, driverId });");
  });
});

describe("embedder: client/src/components/SharedScheduleSheet.tsx", () => {
  const src = readClient("./components/SharedScheduleSheet.tsx");
  it("calls POST /api/rides/calculate-fare through apiRequest", () => {
    expect(src).toContain('apiRequest("POST", "/api/rides/calculate-fare", { distance, duration });');
  });
});

describe("embedder: client/src/pages/RiderDashboard.tsx", () => {
  const src = readClient("./pages/RiderDashboard.tsx");
  it("loads live card via GET /api/fares/rates query", () => {
    expect(src).toContain('queryKey: ["/api/fares/rates"]');
  });
  it("calculate-fare quote runs through apiRequest POST /api/rides/calculate-fare", () => {
    expect(src).toContain("apiRequest('POST', '/api/rides/calculate-fare'");
  });
  it("driver cards use riderDashboardDriverCardFareBand with exact $11-14 band at 3 straight-line mi", () => {
    expect(src).toContain("riderDashboardDriverCardFareBand(distMiles, fareRates)");
    expect(riderDashboardDriverCardFareBand(3, specimen)).toBe("$11-14");
    expect(riderDashboardDriverCardFareBand(3, specimen)).not.toContain("4.00");
  });
});

describe("embedder: client/src/components/ActiveRideCard.tsx", () => {
  const src = readClient("./components/ActiveRideCard.tsx");
  it("loads GET /api/fares/rates and renders activeRideRateFootnote with live cap", () => {
    expect(src).toContain('queryKey: ["/api/fares/rates"]');
    expect(src).toContain("activeRideRateFootnote(fareRates)");
    expect(src).not.toMatch(/\$100 max/);
    expect(activeRideRateFootnote(specimen)).toContain(`$${FARE_CAP_USD} max`);
  });
});