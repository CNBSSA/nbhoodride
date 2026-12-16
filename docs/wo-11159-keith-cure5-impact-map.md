# WO #11159 — Keith cure 5 impact map (ungrouped)

Gate parent: `0da2d51d9ccb2270669a85ccdecf11c7283c3277` (cure 4). Line numbers below are at `wo-11159` head `1f3ecaf4b2a6cdf1ca9d6c9c0a768e5e19df7cde` (cure 7 re-derived). Cure 5 test-file delta (`0da2d51` → `a45dd34`): **added** `server/rental/routes.rent-cars.test.ts` only; **modified** `server/rental/drivers.fleet-holding.test.ts` and `server/rental/cars.listing.test.ts` (−26 duplicate lines; file **not** deleted). Each row is one caller or embedder with one bounded named regression.

| # | Site | File:function (line @ head) | Role | Bounded regression (named) |
|---|------|-------------------------------------|------|---------------------------|
| 1 | `server/rental/drivers.ts:listFleetCarsForDrivers` | (88; hold check 94–95) | Omits fleet cars from driver offer when a browse window overlaps a hold | `drivers.fleet-holding.test.ts` — listFleetCarsForDrivers:65 skips a fleet car when a hold overlaps the browse window |
| 2 | `server/rental/drivers.ts:requestFleetCar` | (126–127) | Refuses driver request when a hold overlaps the quoted weeks (after profile gates) | `drivers.fleet-holding.test.ts` — requestFleetCar:118 refuses when a rental hold overlaps the quoted weeks |
| 3 | `server/rental/drivers.ts:assignFleetCar` | (227; hold check 236–237) | Refuses assign when a hold overlaps the assignment | journey 31 — the desk assigns the car to the driver; journey 31 — and then cannot confirm a public rental over the driver's weeks |
| 4 | `server/rental/drivers.ts:earlyHandoverHoldingRefusal` | (53–58; called from `handOverFleetCar` 446–448) | Early hand-over: car must be free from now until driver start | `drivers.fleet-holding.test.ts` — handOverFleetCar:438 earlyHandoverHoldingRefusal blocks overlap before driver start; handOverFleetCar:438 refuses early hand-over when a rental blocks now until driver start |
| 5 | `server/rental/drivers.ts:handOverFleetCar` | (470–471) | Re-anchor end via `handoverEndsAtAfterHoldingCheck` when a rental blocks extension | `drivers.fleet-holding.test.ts` — handOverFleetCar:441 re-anchor keeps endsAt when rental blocks extension past assignment end |
| 6 | `server/rental/drivers.ts:extendFleetCar` | (596–597) | Refuses extension via `fleetExtensionOverlapsAnotherHold` | `drivers.fleet-holding.test.ts` — extendFleetCar:567 refuses added weeks when a rental hold overlaps the extension window; journey 31 — the desk can add a week while the car is free |
| 7 | `server/rental/bookings.ts:quoteFor` | (52) | `holdingBookings` + `publicCar` in quote payload | `cars.listing.test.ts` — restore-skip-on-overlap; journey 60 — WO11159-9 quote says unavailable for overlap |
| 8 | `server/rental/bookings.ts:requestRental` | (64) | Uses `quoteFor` availability | journey 60 — WO11159-8 overlapping request still refused server-side |
| 9 | `server/rental/bookings.ts:listRenterBookings` | (90) | `publicCar` on each renter booking | journey 30 — the renter sees their rental; journey 32 — the renter sees it as a private owner's car at the owner's price |
| 10 | `server/rental/bookings.ts:confirmRental` | (126) | Confirms only when no overlapping hold | journey 31 — and then cannot confirm a public rental over the driver's weeks |
| 11 | `server/rental/cars.ts:publicListedCar` | (208) | Browse payload: `publicCar` + booked periods | `cars.listing.test.ts` — never leaks booking ids or private fields in bookedPeriods |
| 12 | `server/rental/cars.ts:listAvailableCars` | (237) | `holdingBookings` → `publicListedCar` browse rows | `cars.listing.test.ts` — overlapping window still lists the car tagged booked; hidden-status-listed |
| 13 | `server/rental/routes.ts:GET /api/rent/cars` | (64–65) | HTTP entry calls `listAvailableCars(windowOf(query))` | `routes.rent-cars.test.ts` — returns listAvailableCars rows for the browse window query |
| 14 | `client/src/pages/RentPage.tsx:FindCars` | (99–134; `RentCarBookedNotice` at 134) | Renders API rows; booked tag via `RentCarBookedNotice` | `RentPage.FindCars.node.test.ts` — wires RentCarBookedNotice on the browse card |
| 15 | `client/src/components/rental/RentCarBookedNotice.ts` | (14) | Booked tag + period lines | `RentCarBookedNotice.node.test.ts` — renders the booked tag and period line markup |
| 16 | `vitest.config.ts` esbuild `esbuild-tsx` | (33–41) | Pre-transform `.tsx` so node tests import RentPage / notice | `npm test` FULL: **697/100** (cure 4) +3 `drivers.fleet-holding` +2 `routes.rent-cars` −2 duplicate tests in `cars.listing.test.ts` = **700/101**; +1 file `routes.rent-cars.test.ts` only; rental slice **69** passed (6 files) |
| 17 | `client/src/pages/RentPage.FindCars.node.test.ts` | (59) | Source pin: RentCarBookedNotice import + JSX on FindCars | `RentPage.FindCars.node.test.ts` — RentPage.tsx imports RentCarBookedNotice and mounts it on FindCars (deleting the import or JSX line must RED) |
| 18 | `client/src/pages/RentPage.FindCars.node.test.ts` | (65) | Renders browse card with booked tag | `RentPage.FindCars.node.test.ts` — wires RentCarBookedNotice on the browse card (removing `<RentCarBookedNotice />` from RentPage.tsx must RED) |
| 19 | `client/src/components/rental/RentCarBookedNotice.node.test.ts` | (15) | Booked tag + period markup | `RentCarBookedNotice.node.test.ts` — renders the booked tag and period line markup (deleting this component output must fail) |
| 20 | `client/src/components/rental/RentCarBookedNotice.node.test.ts` | (28) | No tag when not booked for window | `RentCarBookedNotice.node.test.ts` — renders empty when bookedForWindow is not true |
| 21 | `client/src/lib/stripeLoader.node.test.ts` | (12) | Single shared Stripe.js load | `stripeLoader.node.test.ts` — loads once and shares the result |
| 22 | `client/src/lib/stripeLoader.node.test.ts` | (21) | Failed load reports and retries | `stripeLoader.node.test.ts` — a failed download is reported in words and the next call really retries |
| 23 | `scripts/e2e/30-car-rental.journey.mjs` | — | Listed rental + booked tag on confirm | journey 30 — a confirmed car stays listed for those days, tagged booked for the window |
| 24 | `scripts/e2e/30-car-rental.journey.mjs` | — | Booked period privacy | journey 30 — the booked period is named without booking ids |
| 25 | `scripts/e2e/31-fleet-cars-for-drivers.journey.mjs` | — | Assignment overlap browse | journey 31 — the car stays listed for the public on the driver's assigned days, tagged booked |
| 26 | `scripts/e2e/31-fleet-cars-for-drivers.journey.mjs` | — | Outside assignment window | journey 31 — and is available for the public outside that assignment window |
| 27 | `scripts/e2e/32-private-owners.journey.mjs` | — | Owner price on browse | journey 32 — the renter sees it as a private owner's car at the owner's price |
| 28 | `scripts/e2e/32-private-owners.journey.mjs` | — | Drivers never offered private cars | journey 32 — a driver asking for a PG Ride car is never offered it |
| 29 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Overlap list | journey 60 — WO11159-1 overlapping browse still lists the car |
| 30 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Booked tag | journey 60 — WO11159-2 tagged booked for that window |
| 31 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Daily price pin | journey 60 — WO11159-2a daily price is $40.00/day on the public row |
| 32 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Deposit pin | journey 60 — WO11159-2b deposit is $200.00 on the public row |
| 33 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Adjacent window | journey 60 — WO11159-3 adjacent window is available |
| 34 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Before hold | journey 60 — WO11159-4 before the hold is available |
| 35 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Declined not in periods | journey 60 — WO11159-5 declined booking is not in bookedPeriods |
| 36 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Declined label | journey 60 — WO11159-5a declined hold status is declined, not cancelled |
| 37 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Past returned omitted | journey 60 — WO11159-5b past returned stay is not in bookedPeriods |
| 38 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Sorted periods | journey 60 — WO11159-5c bookedPeriods are sorted by start |
| 39 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Dates-only periods | journey 60 — WO11159-6 bookedPeriods have only dates |
| 40 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | No booking id on row | journey 60 — WO11159-7 no booking id on the public row |
| 41 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Server refuse overlap | journey 60 — WO11159-8 overlapping request still refused server-side |
| 42 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Quote unavailable | journey 60 — WO11159-9 quote says unavailable for overlap |
| 43 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Quote $40/$200 | journey 60 — WO11159-9a quote rental total is $40.00 for one day |
| 44 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Hidden car | journey 60 — WO11159-10 hidden car not listed |
| 45 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Assignment in periods | journey 60 — WO11159-11 assignment period is in bookedPeriods |
| 46 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Assignment blocks browse | journey 60 — WO11159-12 assignment blocks that browse window |

**FULL local vitest (cure 5 restored tree):** `npm test` — **101** files, **700** passed, **0** failed, **0** skipped.