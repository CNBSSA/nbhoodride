import { defineConfig } from "vitest/config";
import * as esbuild from "esbuild";
import path from "path";

// Minimal Vitest config — AH-064 seed.
//
// Why no jsdom: every test we care about right now is server-side logic
// (storage, migrations, webhooks, money math). UI tests will land when we
// start writing them; switch to environment: "jsdom" in that file's local
// config.
//
// Why no coverage thresholds yet: zero existing tests means any threshold
// would either be 0% (useless) or block the build instantly. Once a baseline
// is established (a few hundred lines covered), add e.g.
// coverage: { provider: "v8", lines: 60, statements: 60 } here.
// Client-side tests that need no DOM are named *.node.test.ts and run here;
// tests that touch window/sessionStorage (client/src/lib/pwaInstall.test.ts)
// wait for a jsdom environment.
//
// Node embedders (WO #11159 — one row per named vitest, full titles):
//   RentPage.FindCars.node.test.ts — RentPage.tsx imports RentCarBookedNotice and mounts it on FindCars (deleting the import or JSX line must RED)
//   RentPage.FindCars.node.test.ts — wires RentCarBookedNotice on the browse card (removing <RentCarBookedNotice /> from RentPage.tsx must RED)
//   RentCarBookedNotice.node.test.ts — renders the booked tag and period line markup (deleting this component output must fail)
//   RentCarBookedNotice.node.test.ts — renders empty when bookedForWindow is not true
//   stripeLoader.node.test.ts — loads once and shares the result
//   stripeLoader.node.test.ts — a failed download is reported in words and the next call really retries
//
// FULL suite reconciliation (cure 4 → cure 5 @ wo-11159): 697 tests / 100 files
//   +3 drivers.fleet-holding tests +2 routes.rent-cars tests −2 duplicate tests removed from cars.listing.test.ts = 700 tests;
//   +1 file routes.rent-cars.test.ts (sole added test file in cure 5); drivers.fleet-holding.test.ts and cars.listing.test.ts modified (cars.listing.test.ts not deleted) = 101 files.
export default defineConfig({
  plugins: [
    {
      name: "esbuild-tsx",
      enforce: "pre",
      async transform(code, id) {
        if (!id.endsWith(".tsx")) return;
        const result = await esbuild.transform(code, { loader: "tsx", jsx: "automatic", format: "esm" });
        return { code: result.code, map: result.map };
      },
    },
  ],
  test: {
    environment: "node",
    include: ["server/**/*.test.ts", "shared/**/*.test.ts", "client/src/**/*.node.test.ts", "scripts/**/*.test.mjs"],
    testTimeout: 15_000,
  },
  resolve: {
    alias: {
      "@shared": path.resolve(__dirname, "shared"),
      "@": path.resolve(__dirname, "client/src"),
    },
  },
});
