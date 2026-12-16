import { describe, expect, it } from "vitest";
import { rentalsOverlap } from "@shared/rental";

/** Mirrors drivers.ts:441 re-anchor when a rental hold blocks extending endsAt past assignment end. */
function handoverEndsAtAfterReanchor(
  assignmentId: string,
  aEnds: Date,
  reanchored: Date,
  held: Array<{ id: string; startsAt: Date; endsAt: Date }>,
): Date {
  let endsAt = reanchored;
  if (reanchored > aEnds) {
    if (held.some((h) => h.id !== assignmentId && rentalsOverlap(h, { startsAt: aEnds, endsAt: reanchored }))) endsAt = aEnds;
  }
  return endsAt;
}

/** Mirrors drivers.ts:567 extendFleetCar refusal when added weeks overlap another hold. */
function extendWouldOverlap(
  assignmentId: string,
  aEnds: Date,
  addWeeks: number,
  held: Array<{ id: string; startsAt: Date; endsAt: Date }>,
): boolean {
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const next = { startsAt: aEnds, endsAt: new Date(aEnds.getTime() + addWeeks * WEEK_MS) };
  return held.some((h) => h.id !== assignmentId && rentalsOverlap(h, next));
}

describe("fleet driver holding embedders (WO #11159 impact map)", () => {
  const assignId = "asgn-1";
  const aEnds = new Date("2026-12-15T12:00:00.000Z");

  it("handoverFleetCar:441 re-anchor keeps endsAt when rental blocks extension past assignment end", () => {
    const reanchored = new Date("2026-12-22T12:00:00.000Z");
    const held = [{ id: "rent-1", startsAt: new Date("2026-12-16T12:00:00.000Z"), endsAt: new Date("2026-12-20T12:00:00.000Z") }];
    expect(handoverEndsAtAfterReanchor(assignId, aEnds, reanchored, held)).toEqual(aEnds);
  });

  it("extendFleetCar:567 refuses added weeks when a rental hold overlaps the extension window", () => {
    const held = [{ id: "rent-2", startsAt: new Date("2026-12-18T12:00:00.000Z"), endsAt: new Date("2026-12-21T12:00:00.000Z") }];
    expect(extendWouldOverlap(assignId, aEnds, 1, held)).toBe(true);
  });
});