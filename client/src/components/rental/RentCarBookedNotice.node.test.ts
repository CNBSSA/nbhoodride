import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RentCarBookedNotice } from "./RentCarBookedNotice";

describe("RentCarBookedNotice (WO #11159)", () => {
  const car = {
    id: "car-ui",
    bookedForWindow: true as const,
    bookedPeriods: [
      { startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-13T10:00:00.000Z" },
    ],
  };

  it("renders the booked tag and period line markup (deleting this component output must fail)", () => {
    const html = renderToStaticMarkup(
      createElement(RentCarBookedNotice, {
        car,
        fromIso: "2026-12-11T10:00:00.000Z",
        toIso: "2026-12-12T10:00:00.000Z",
      }),
    );
    expect(html).toContain('data-testid="tag-rent-car-booked-car-ui"');
    expect(html).toContain("Booked for these dates");
    expect(html).toContain('data-testid="text-rent-car-booked-period-car-ui"');
  });

  it("renders empty when bookedForWindow is not true", () => {
    const html = renderToStaticMarkup(
      createElement(RentCarBookedNotice, {
        car: { ...car, bookedForWindow: false },
        fromIso: "2026-12-11T10:00:00.000Z",
        toIso: "2026-12-12T10:00:00.000Z",
      }),
    );
    expect(html).toBe("");
  });
});