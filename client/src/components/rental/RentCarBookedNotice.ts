import { createElement } from "react";
import { bookedPeriodsOverlappingWindow } from "@shared/rental";

export interface RentBrowseCarBooked {
  id: string;
  bookedForWindow?: boolean;
  bookedPeriods: { startsAt: string; endsAt: string }[];
}

const when = (s: string) =>
  new Date(s).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Booked tag and period lines on the renter browse card (WO #11159). */
export function RentCarBookedNotice({ car, fromIso, toIso }: { car: RentBrowseCarBooked; fromIso: string; toIso: string }) {
  if (car.bookedForWindow !== true) return null;
  const shown =
    fromIso && toIso
      ? bookedPeriodsOverlappingWindow(car.bookedPeriods ?? [], { startsAt: fromIso, endsAt: toIso })
      : (car.bookedPeriods ?? []);
  return createElement(
    "div",
    { className: "space-y-1" },
    createElement(
      "p",
      { className: "text-sm text-amber-700 dark:text-amber-500", "data-testid": `tag-rent-car-booked-${car.id}` },
      "Booked for these dates — try other days before or after.",
    ),
    ...shown.map((p) =>
      createElement(
        "p",
        {
          key: `${p.startsAt}-${p.endsAt}`,
          className: "text-sm text-amber-800 dark:text-amber-400",
          "data-testid": `text-rent-car-booked-period-${car.id}`,
        },
        `${when(p.startsAt)} – ${when(p.endsAt)}`,
      ),
    ),
  );
}