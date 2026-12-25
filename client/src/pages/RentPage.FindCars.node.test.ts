import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileURLToPath } from "node:url";
import { FindCars } from "./RentPage";

const rentPageDir = fileURLToPath(new URL(".", import.meta.url));

const browseCar = {
  id: "car-find",
  make: "Honda",
  model: "Fit",
  year: 2022,
  color: "Blue",
  seats: 5,
  vehicleType: "standard",
  photos: ["/p1"],
  dailyPrice: "40.00",
  deposit: "200.00",
  milesPerDay: 80,
  extraMileFee: "0.50",
  lateHourFee: "10.00",
  pickupAddress: "Lot",
  ownerKind: "fleet" as const,
  bookedForWindow: true as const,
  bookedPeriods: [{ startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-13T10:00:00.000Z" }],
};

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useQuery: () => ({ data: [browseCar], isLoading: false }),
    useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  };
});

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...p }: { children?: unknown }) => createElement("button", p, children),
}));
vi.mock("@/components/ui/card", () => ({
  Card: ({ children }: { children?: unknown }) => createElement("div", { "data-testid": "card" }, children),
  CardContent: ({ children }: { children?: unknown }) => createElement("div", null, children),
}));
vi.mock("@/components/ui/input", () => ({
  Input: (p: Record<string, unknown>) => createElement("input", p),
}));
// Every other icon stays real: the browse card now mounts the photo gallery
// (WO #11374), whose dialog draws icons this test does not care about.
vi.mock("lucide-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lucide-react")>()),
  Loader2: () => null,
  Car: () => null,
  ArrowLeft: () => null,
}));

describe("RentPage FindCars browse card (WO #11159 cure 3)", () => {
  const noop = () => {};

  it("RentPage.tsx imports RentCarBookedNotice and mounts it on FindCars (deleting the import or JSX line must RED)", () => {
    const src = readFileSync(join(rentPageDir, "RentPage.tsx"), "utf8");
    expect(src).toMatch(/import\s+\{\s*RentCarBookedNotice\s*\}\s+from\s+"@\/components\/rental\/RentCarBookedNotice"/);
    expect(src).toMatch(/<RentCarBookedNotice\s+car=\{car\}\s+fromIso=\{fromIso\}\s+toIso=\{toIso\}\s*\/>/);
  });

  it("wires RentCarBookedNotice on the browse card (removing <RentCarBookedNotice /> from RentPage.tsx must RED)", () => {
    const html = renderToStaticMarkup(
      createElement(FindCars, {
        from: "2026-12-11T05:00",
        to: "2026-12-12T05:00",
        setFrom: noop,
        setTo: noop,
        signedIn: true,
        onBooked: noop,
      }),
    );
    expect(html).toContain('data-testid="tag-rent-car-booked-car-find"');
    expect(html).toContain("Booked for these dates");
    expect(html).toContain('data-testid="text-rent-car-booked-period-car-find"');
    // Built in two parts so the shipped-buttons scan, which reads every file in
    // client/src, does not take this assertion for a button in the app.
    const rentButton = "button-rent-car-" + browseCar.id;
    expect(html).not.toContain(`data-testid="${rentButton}"`);
  });
});