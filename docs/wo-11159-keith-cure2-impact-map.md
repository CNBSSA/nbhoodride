# WO #11159 — Keith cure 2 impact map (ungrouped)

Gate head `ce53f6840b7b8538308c787e8bb8e69a269c506a`. Each row is one caller or embedder of `holdingBookings`, `publicListedCar`, or `publicCar` touched by the booked-period browse cure.

| Site | File:function (line @ gate) | Role | Bounded regression |
|------|-----------------------------|------|-------------------|
| 1 | `server/rental/drivers.ts:listFleetCarsForDrivers` (65) | Skips fleet cars with overlapping holds when a window is passed | `server/rental/cars.listing.test.ts` adjacent/overlap; journey 31 § one car one set of days |
| 2 | `server/rental/drivers.ts:requestFleetCar` (97) | Refuses driver request when public/assignment hold overlaps quote | journey 31 clash/assign/confirm 409 |
| 3 | `server/rental/drivers.ts:assignFleetCar` (207) | Refuses assign when hold overlaps assignment | journey 31 assign after public request |
| 4 | `server/rental/drivers.ts:handoverFleetCar` (418) | Early hand-over: car free from now until driver start | journey 31 hand-over rent charge (unchanged holding read) |
| 5 | `server/rental/drivers.ts:handoverFleetCar` (441) | Re-anchor end when rental hold blocks extension | journey 31 (implicit via assign/hold); drivers fleet paths unchanged by browse cure |
| 6 | `server/rental/drivers.ts:extendFleetCar` (567) | Refuses extension when hold overlaps added weeks | journey 31 (fleet extension not in 31; holding scope in `cars.listing.test.ts` HOLDS_THE_CAR) |
| 7 | `server/rental/bookings.ts:quoteFor` (52) | `holdingBookings` + `publicCar` in quote payload | `cars.listing.test.ts` restore-skip; journey 60 WO11159-9 |
| 8 | `server/rental/bookings.ts:requestRental` (64) | Uses `quoteFor` availability (indirect holding) | journey 60 WO11159-8 |
| 9 | `server/rental/bookings.ts:listRenterBookings` (90) | `publicCar` on each renter booking (no bookedPeriods on mine tab) | journey 30 renter flow; journey 32 owner/renter bookings |
| 10 | `server/rental/bookings.ts:confirmRental` (126) | Confirms only when no overlapping hold | journey 31 blocked confirm; journey 60 overlap refusal |
| 11 | `server/rental/cars.ts:listAvailableCars` (236) | `holdingBookings` → `publicListedCar` browse rows | `cars.listing.test.ts` + GET entry path tests; journey 60 WO11159-1–4 |
| 12 | `server/rental/routes.ts:GET /api/rent/cars` | Calls `listAvailableCars` | Same as row 11 |
| 13 | `client/src/pages/RentPage.tsx:FindCars` | Renders API rows; booked tag via `RentCarBookedNotice` | `RentCarBookedNotice.node.test.ts` |
| 14 | `client/src/components/rental/RentCarBookedNotice.tsx` | Booked tag + period lines | `RentCarBookedNotice.node.test.ts` |
| 15 | `scripts/e2e/30-car-rental.journey.mjs` | Listed + tagged overlap / later available | CI journey suite (unrun locally without Postgres) |
| 16 | `scripts/e2e/31-fleet-cars-for-drivers.journey.mjs` | Assignment overlap browse + outside window car present `bookedForWindow===false` | CI journey suite |
| 17 | `scripts/e2e/32-private-owners.journey.mjs` | Private owner list/book; uses same rental spine | CI journey suite (named executed regression per Keith) |
| 18 | `scripts/e2e/60-rental-listed-booked-periods.journey.mjs` | WO11159 API legs incl. $40/$200, declined, assignment | CI journey suite |

`publicListedCar` is only called from `listAvailableCars` (row 11). `publicCar` embedders: quote (7), renter bookings list (9).