# WO #11159 — Keith cure 3 impact map (ungrouped)

Gate head before cure 3: `0f3edf00a687410b05243b9c78933da46731e596`. Each row is one caller or embedder of `holdingBookings`, `publicListedCar`, or `publicCar` in the booked-period browse cure scope, with one bounded named regression.

| # | Site | File:function (line @ gate) | Role | Bounded regression (named) |
|---|------|-----------------------------|------|---------------------------|
| 1 | `server/rental/drivers.ts:listFleetCarsForDrivers` | (65) | Skips fleet cars with overlapping holds when a window is passed | `cars.listing.test.ts` — overlapping window still lists the car tagged booked; journey 31 — the car stays listed for the public on the driver's assigned days, tagged booked |
| 2 | `server/rental/drivers.ts:requestFleetCar` | (97) | Refuses driver request when public/assignment hold overlaps quote | journey 31 — a public renter may still ask for those days while the driver's is only a request |
| 3 | `server/rental/drivers.ts:assignFleetCar` | (207) | Refuses assign when hold overlaps assignment | journey 31 — and then cannot confirm a public rental over the driver's weeks |
| 4 | `server/rental/drivers.ts:handOverFleetCar` | (418) | Early hand-over: car free from now until driver start | journey 31 — when the first week cannot be charged, the car is not handed over |
| 5 | `server/rental/drivers.ts:handOverFleetCar` | (441) | Re-anchor end when rental hold blocks extension | `drivers.fleet-holding.test.ts` — handoverFleetCar:441 re-anchor keeps endsAt when rental blocks extension past assignment end |
| 6 | `server/rental/drivers.ts:extendFleetCar` | (567) | Refuses extension when hold overlaps added weeks | `drivers.fleet-holding.test.ts` — extendFleetCar:567 refuses added weeks when a rental hold overlaps the extension window; journey 31 — the desk can add a week while the car is free |
| 7 | `server/rental/bookings.ts:quoteFor` | (52) | `holdingBookings` + `publicCar` in quote payload | `cars.listing.test.ts` — restore-skip-on-overlap; journey 60 — WO11159-9 quote says unavailable for overlap |
| 8 | `server/rental/bookings.ts:requestRental` | (64) | Uses `quoteFor` availability | journey 60 — WO11159-8 overlapping request still refused server-side |
| 9 | `server/rental/bookings.ts:listRenterBookings` | (90) | `publicCar` on each renter booking | journey 30 — renter request/confirm flow; journey 32 — the renter asks for it for 2 days |
| 10 | `server/rental/bookings.ts:confirmRental` | (126) | Confirms only when no overlapping hold | journey 31 — and then cannot confirm a public rental over the driver's weeks; journey 60 — WO11159-8 |
| 11 | `server/rental/cars.ts:publicListedCar` | (209) | Browse payload: `publicCar` + booked periods | `cars.listing.test.ts` — never leaks booking ids or private fields in bookedPeriods |
| 12 | `server/rental/cars.ts:listAvailableCars` | (236) | `holdingBookings` → `publicListedCar` browse rows | `cars.listing.test.ts` — does not skip a listed qualified car when a hold overlaps the browse window; hidden-status-listed |
| 13 | `server/rental/routes.ts:GET /api/rent/cars` | (65) | Calls `listAvailableCars` with browse window | `cars.listing.test.ts` — GET /api/rent/cars entry path (listAvailableCars) — does not skip a listed qualified car when a hold overlaps the browse window |
| 14 | `client/src/pages/RentPage.tsx:FindCars` | (~134) | Renders API rows; booked tag via `RentCarBookedNotice` | `RentPage.FindCars.node.test.ts` — wires RentCarBookedNotice on the browse card |
| 15 | `client/src/components/rental/RentCarBookedNotice.ts` | (14) | Booked tag + period lines | `RentCarBookedNotice.node.test.ts` — renders the booked tag and period line markup |
| 16 | `scripts/e2e/30-car-rental.journey.mjs` | — | Listed rental end-to-end | journey 30 — listed + overlap browse legs (unrun locally without Postgres) |
| 17 | `scripts/e2e/31-fleet-cars-for-drivers.journey.mjs` | — | Assignment overlap browse + outside window | journey 31 — and is available for the public outside that assignment window |
| 18 | `scripts/e2e/32-private-owners.journey.mjs` | — | Private owner list/book | journey 32 — the renter sees it as a private owner's car at the owner's price; a driver asking for a PG Ride car is never offered it |
| 19 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | — | WO11159 API legs | journey 60 — WO11159-1 overlapping browse still lists the car through WO11159-12 assignment blocks that browse window (unrun locally without Postgres) |

`publicCar` embedders: `bookings.ts:quoteFor` (row 7), `bookings.ts:listRenterBookings` (row 9), `cars.ts:publicListedCar` (row 11, calls `publicCar` at line 209). `publicListedCar` is only called from `listAvailableCars` (row 12). `listAvailableCars` is only called from `routes.ts` GET (row 13).