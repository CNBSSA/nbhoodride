# WO #11159 — Keith cure 4 impact map (ungrouped)

Gate head at cure 4 start: `6e85cc431a1ab08fd4c487273f9af35dbdb01186`. Each row is one caller or embedder of `holdingBookings`, `publicListedCar`, or `publicCar`, or shared browse config, with one bounded named regression.

| # | Site | File:function (line @ cure 4 head) | Role | Bounded regression (named) |
|---|------|-----------------------------------|------|---------------------------|
| 1 | `server/rental/drivers.ts:listFleetCarsForDrivers` | (86) | Omits fleet cars from driver offer when a browse window overlaps a hold | `drivers.fleet-holding.test.ts` — listFleetCarsForDrivers:65 skips a fleet car when a hold overlaps the browse window |
| 2 | `server/rental/drivers.ts:requestFleetCar` | (118) | Refuses driver request when a hold overlaps the quoted weeks | journey 31 — asking for a car before applying to drive is refused; clash flow uses holding at assign/confirm |
| 3 | `server/rental/drivers.ts:assignFleetCar` | (228) | Refuses assign when a hold overlaps the assignment | journey 31 — the desk assigns the car to the driver; journey 31 — and then cannot confirm a public rental over the driver's weeks |
| 4 | `server/rental/drivers.ts:handOverFleetCar` | (438–440) | Early hand-over: car must be free from now until driver start | journey 31 — when the first week cannot be charged, the car is not handed over |
| 5 | `server/rental/drivers.ts:handOverFleetCar` | (462–463) | Re-anchor end via `handoverEndsAtAfterHoldingCheck` when a rental blocks extension | `drivers.fleet-holding.test.ts` — handOverFleetCar:441 re-anchor keeps endsAt when rental blocks extension past assignment end |
| 6 | `server/rental/drivers.ts:extendFleetCar` | (588–589) | Refuses extension via `fleetExtensionOverlapsAnotherHold` | `drivers.fleet-holding.test.ts` — extendFleetCar:567 refuses added weeks when a rental hold overlaps the extension window; journey 31 — the desk can add a week while the car is free |
| 7 | `server/rental/bookings.ts:quoteFor` | (52) | `holdingBookings` + `publicCar` in quote payload | `cars.listing.test.ts` — restore-skip-on-overlap; journey 60 — WO11159-9 quote says unavailable for overlap |
| 8 | `server/rental/bookings.ts:requestRental` | (64) | Uses `quoteFor` availability | journey 60 — WO11159-8 overlapping request still refused server-side |
| 9 | `server/rental/bookings.ts:listRenterBookings` | (90) | `publicCar` on each renter booking | journey 30 — the renter sees their rental; journey 32 — the renter sees it as a private owner's car at the owner's price |
| 10 | `server/rental/bookings.ts:confirmRental` | (126) | Confirms only when no overlapping hold | journey 31 — and then cannot confirm a public rental over the driver's weeks; journey 60 — WO11159-8 overlapping request still refused server-side (confirm path shares holding rule) |
| 11 | `server/rental/cars.ts:publicListedCar` | (208) | Browse payload: `publicCar` + booked periods | `cars.listing.test.ts` — never leaks booking ids or private fields in bookedPeriods |
| 12 | `server/rental/cars.ts:listAvailableCars` | (237) | `holdingBookings` → `publicListedCar` browse rows | `cars.listing.test.ts` — overlapping window still lists the car tagged booked; hidden-status-listed |
| 13 | `server/rental/routes.ts:GET /api/rent/cars` | (64–65) | HTTP entry calls `listAvailableCars(windowOf(query))` | `cars.listing.test.ts` — GET /api/rent/cars entry path (listAvailableCars) — does not skip a listed qualified car when a hold overlaps the browse window |
| 14 | `client/src/pages/RentPage.tsx:FindCars` | (~134) | Renders API rows; booked tag via `RentCarBookedNotice` | `RentPage.FindCars.node.test.ts` — wires RentCarBookedNotice on the browse card |
| 15 | `client/src/components/rental/RentCarBookedNotice.ts` | (14) | Booked tag + period lines | `RentCarBookedNotice.node.test.ts` — renders the booked tag and period line markup |
| 16 | `vitest.config.ts` | (19–29) | esbuild pre-transform for every `.tsx` so `*.node.test.ts` can import RentPage/notice | full local suite includes `client/src/**/*.node.test.ts`; rental WO tests: 66 passed in rental slice (`npm test -- server/rental client/src/pages/RentPage.FindCars.node.test.ts client/src/components/rental shared/rental.test.ts`) |
| 17 | `scripts/e2e/30-car-rental.journey.mjs` | — | Listed rental + booked tag on confirm | journey 30 — a confirmed car stays listed for those days, tagged booked for the window |
| 18 | `scripts/e2e/30-car-rental.journey.mjs` | — | Booked period privacy | journey 30 — the booked period is named without booking ids |
| 19 | `scripts/e2e/31-fleet-cars-for-drivers.journey.mjs` | — | Assignment overlap browse | journey 31 — the car stays listed for the public on the driver's assigned days, tagged booked |
| 20 | `scripts/e2e/31-fleet-cars-for-drivers.journey.mjs` | — | Outside assignment window | journey 31 — and is available for the public outside that assignment window |
| 21 | `scripts/e2e/32-private-owners.journey.mjs` | — | Owner price on browse | journey 32 — the renter sees it as a private owner's car at the owner's price |
| 22 | `scripts/e2e/32-private-owners.journey.mjs` | — | Drivers never offered private cars | journey 32 — a driver asking for a PG Ride car is never offered it |
| 23 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Overlap list | journey 60 — WO11159-1 overlapping browse still lists the car |
| 24 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Booked tag + $40/$200 | journey 60 — WO11159-2 tagged booked for that window; WO11159-2a daily price is $40.00/day; WO11159-2b deposit is $200.00 |
| 25 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Adjacent / before window | journey 60 — WO11159-3 adjacent window is available; WO11159-4 before the hold is available |
| 26 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Declined + periods shape | journey 60 — WO11159-5 declined booking is not in bookedPeriods; WO11159-5a declined hold status is declined; WO11159-5c bookedPeriods are sorted by start; WO11159-6 bookedPeriods have only dates; WO11159-7 no booking id on the public row |
| 27 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Server refuse + quote | journey 60 — WO11159-8 overlapping request still refused server-side; WO11159-9 quote says unavailable for overlap |
| 28 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Assignment periods | journey 60 — WO11159-11 assignment period is in bookedPeriods; WO11159-12 assignment blocks that browse window |
| 29 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | Hidden car | journey 60 — WO11159-10 hidden car not listed |

`publicCar` embedders: `bookings.ts:quoteFor` (row 7), `bookings.ts:listRenterBookings` (row 9), `cars.ts:publicListedCar` (row 11). `publicListedCar` is only called from `listAvailableCars` (row 12). `listAvailableCars` is only called from `routes.ts` GET (row 13).