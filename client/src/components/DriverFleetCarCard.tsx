/**
 * "No car? Drive a PG Ride car" — for driver applicants and drivers
 * (Car Rental Master Plan, phase 3). Shows the driver's PG Ride car if they
 * have one or asked for one, and otherwise lets them ask for one by the week.
 * Only PG Ride's own cars are offered to drivers. Shown only while
 * RENTAL_ENABLED is on.
 *
 * WO #11375: shows the saved Stripe card and records consent for the weekly
 * rent amounts before the driver asks for a car. Gate 1: consent checkbox is
 * per car; form (start/weeks/earnings) survives card-setup via sessionStorage.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Car, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RentalSavedCardPanel, cardSetupReturnHref, useRentalSavedCard } from "@/components/rental/RentalSavedCardPanel";
import { clearFleetRequestDraft, loadFleetRequestDraft, saveFleetRequestDraft } from "@/lib/rentalFormDraft";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { DRIVER_ASSIGNMENT_WORDS, money, type DriverAssignmentStatus } from "@shared/rental";
import {
  buildDriverRentConsent,
  buildDriverReturnConsent,
  confirmCardButtonLabel,
  driverRentConsentText,
  driverReturnConsentText,
  needsFreshPaymentConsent,
  paymentRecoveryMessage,
} from "@shared/rentalPaymentConsent";

interface FleetCar { id: string; make: string; model: string; year: number; color: string; seats: number; photos: string[]; weeklyRent: string; pickupAddress: string | null }
interface ReturnCharge {
  damageAmount: number; lateCharge: number; owedTotal: number; fromEarnings: number; fromCard: number;
}
interface MyCar {
  id: string; status: DriverAssignmentStatus; startsAt: string; endsAt: string; weeks: number; weeklyRent: string;
  paidThrough: string | null; paymentStatus: string; paymentError: string | null; car: FleetCar & { licensePlate?: string };
  rentFromEarningsAgreedAt: string | null; lateHours: number | null; lateCharge: string | null; damageAmount: string | null; damageNote: string | null;
  /** Cure 4: exact return/damage still owed when ended and Confirm card is offered. */
  returnCharge?: ReturnCharge | null;
}

const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "—");
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Profile path with a flag so card-setup return re-opens this card. */
function fleetReturnPath(): string {
  return "/?fleetDraft=1";
}

export function DriverFleetCarCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const draft = loadFleetRequestDraft();
  const start = new Date(Date.now() + 26 * 3600_000); start.setMinutes(0, 0, 0);
  const [open, setOpen] = useState(!!draft?.open || (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("fleetDraft") === "1"));
  const [from, setFrom] = useState(draft?.from || localInput(start));
  const [weeks, setWeeks] = useState(draft?.weeks || "1");
  const [fromEarnings, setFromEarnings] = useState(!!draft?.fromEarnings);
  // Per-car consent — ticking one car must not enable Ask on another.
  // Cure 3: restore the car after card-setup, but NEVER silently re-tick consent
  // after a card change — the driver must tick again.
  const [consentByCar, setConsentByCar] = useState<Record<string, boolean>>({});
  const [draftCarId, setDraftCarId] = useState<string | undefined>(draft?.carId);
  const { card, gate } = useRentalSavedCard();
  const { data: mine, isLoading } = useQuery<MyCar | null>({ queryKey: ["/api/driver/fleet-car"] });
  const fromIso = from ? new Date(from).toISOString() : "";
  const toIso = fromIso ? new Date(new Date(from).getTime() + Math.max(1, Number(weeks) || 1) * 7 * 86400_000).toISOString() : "";
  const { data: offer } = useQuery<{ cars: FleetCar[]; terms: string; maxWeeks: number; earningsAgreement?: string }>({
    queryKey: [`/api/driver/fleet-cars?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`],
    enabled: open && !mine && !!fromIso,
  });
  // Skip the mount run so restoring from/weeks/earnings/card does not wipe draftCarId.
  const skipConsentReset = useRef(true);
  useEffect(() => {
    if (skipConsentReset.current) {
      skipConsentReset.current = false;
      return;
    }
    // Amounts or card changed: require a fresh tick. Keep the car on card-only change.
    setConsentByCar({});
  }, [weeks, fromEarnings, from, card?.id, card?.last4]);
  useEffect(() => {
    saveFleetRequestDraft({ from, weeks, fromEarnings, open, carId: draftCarId });
  }, [from, weeks, fromEarnings, open, draftCarId]);
  const ask = useMutation({
    mutationFn: async (carId: string) => {
      const chosen = offer?.cars.find((c) => c.id === carId);
      if (!chosen) throw new Error("That car is no longer offered. Refresh and try again.");
      const paymentConsent = buildDriverRentConsent(
        { weeklyRent: chosen.weeklyRent, weeks: Number(weeks) },
        fromEarnings,
        card,
      );
      return (await apiRequest("POST", "/api/driver/fleet-car/request", {
        carId, startsAt: fromIso, weeks: Number(weeks), rentFromEarnings: fromEarnings, paymentConsent,
      })).json();
    },
    onSuccess: () => {
      clearFleetRequestDraft();
      toast({ title: "Asked for the car", description: "PG Ride confirms it shortly. Nothing is charged until you collect it." });
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/driver/fleet-car"] });
    },
    onError: (e: Error) => toast({ title: "Could not ask for the car", description: e.message, variant: "destructive" }),
  });
  const cancel = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/driver/fleet-car/cancel", {})).json(),
    onSuccess: () => { toast({ title: "Cancelled", description: "Nothing was charged." }); queryClient.invalidateQueries({ queryKey: ["/api/driver/fleet-car"] }); },
    onError: (e: Error) => toast({ title: "Could not cancel", description: e.message, variant: "destructive" }),
  });
  const earnings = useMutation({
    mutationFn: async (agree: boolean) => (await apiRequest("POST", "/api/driver/fleet-car/rent-from-earnings", { agree })).json(),
    onSuccess: (a: any) => { toast({ title: a?.rentFromEarningsAgreedAt ? "Rent comes from your earnings first" : "Rent goes on your card", description: "From the next week not yet charged." }); queryClient.invalidateQueries({ queryKey: ["/api/driver/fleet-car"] }); },
    onError: (e: Error) => toast({ title: "Could not save that", description: e.message, variant: "destructive" }),
  });
  const confirmFleetCard = useMutation({
    mutationFn: async () => {
      if (!mine) throw new Error("No PG Ride car to confirm a card for.");
      // Cure 4: ended damage/return consents to exact owed split; otherwise weekly rent.
      const paymentConsent = mine.status === "ended" && mine.returnCharge
        ? buildDriverReturnConsent(mine.returnCharge, card)
        : buildDriverRentConsent(
          { weeklyRent: mine.weeklyRent, weeks: mine.weeks },
          !!mine.rentFromEarningsAgreedAt,
          card,
        );
      return (await apiRequest("POST", "/api/driver/fleet-car/payment-consent", { paymentConsent })).json();
    },
    onSuccess: () => {
      toast({ title: "Card confirmed", description: "PG Ride can charge the card you just confirmed." });
      queryClient.invalidateQueries({ queryKey: ["/api/driver/fleet-car"] });
    },
    onError: (e: Error) => toast({ title: "Could not confirm card", description: e.message, variant: "destructive" }),
  });

  if (isLoading) return null;
  if (mine) {
    return (
      <Card data-testid="card-my-fleet-car">
        <CardContent className="p-4 space-y-1">
          <p className="font-semibold flex items-center gap-2"><Car className="w-4 h-4" /> Your PG Ride car</p>
          <p className="text-sm">{mine.car.year} {mine.car.make} {mine.car.model} · {mine.car.color}{mine.car.licensePlate ? ` · ${mine.car.licensePlate}` : ""}</p>
          <p className="text-sm" data-testid="text-fleet-car-status">{DRIVER_ASSIGNMENT_WORDS[mine.status] ?? mine.status}</p>
          <p className="text-xs text-muted-foreground">{money(mine.weeklyRent)} a week · {day(mine.startsAt)} → {day(mine.endsAt)}{mine.status === "active" ? ` · rent paid to ${day(mine.paidThrough)}` : ""}{mine.car.pickupAddress ? ` · ${mine.car.pickupAddress}` : ""}</p>
          {mine.paymentStatus === "due" && <p className="text-xs text-destructive">This week's rent has not gone through. Update your card; PG Ride will retry it.</p>}
          {(() => {
            const recovery = paymentRecoveryMessage(mine.paymentStatus, mine.paymentError);
            if (!recovery) return null;
            const canConfirm = needsFreshPaymentConsent(mine.paymentError);
            const confirmAmount = mine.status === "ended" && mine.returnCharge
              ? mine.returnCharge.fromCard
              : Number(mine.weeklyRent) || 0;
            const confirmLabel = confirmCardButtonLabel(card, confirmAmount);
            return (
              <div className="space-y-1" data-testid="fleet-payment-recovery">
                <p className="text-xs text-destructive" data-testid="text-fleet-payment-error">{recovery}</p>
                {mine.status === "ended" && mine.returnCharge && (
                  <p className="text-xs text-muted-foreground" data-testid="text-fleet-confirm-owed">
                    {driverReturnConsentText(mine.returnCharge)}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Link href={cardSetupReturnHref(fleetReturnPath())}>
                    <Button variant="outline" size="sm" data-testid="button-fleet-update-card">Update card</Button>
                  </Link>
                  {canConfirm && (
                    <Button
                      variant="default"
                      size="sm"
                      disabled={confirmFleetCard.isPending || !card}
                      onClick={() => confirmFleetCard.mutate()}
                      data-testid="button-fleet-confirm-card"
                    >
                      {confirmLabel}
                    </Button>
                  )}
                </div>
              </div>
            );
          })()}
          {mine.status === "active" && new Date(mine.endsAt).getTime() < Date.now() && (
            <p className="text-xs text-destructive" data-testid="text-fleet-car-late">Your weeks ended {day(mine.endsAt)}. Every hour you keep the car is charged at {money(Number(mine.weeklyRent) / 168)}, and the car may be stopped remotely. Bring it back now.</p>
          )}
          <div className="flex items-center justify-between gap-2 pt-1">
            <p className="text-xs text-muted-foreground" data-testid="text-fleet-rent-source">Rent is paid {mine.rentFromEarningsAgreedAt ? "from your PG Ride earnings first, then your card" : "by your card"}.</p>
            <Button variant="outline" size="sm" disabled={earnings.isPending} onClick={() => earnings.mutate(!mine.rentFromEarningsAgreedAt)} data-testid="button-fleet-rent-from-earnings">
              {mine.rentFromEarningsAgreedAt ? "Pay by card instead" : "Pay from earnings"}
            </Button>
          </div>
          {(mine.status === "requested" || mine.status === "assigned") && (
            <Button variant="outline" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()} data-testid="button-cancel-fleet-car">Cancel (free)</Button>
          )}
        </CardContent>
      </Card>
    );
  }
  return (
    <Card data-testid="card-fleet-car-offer">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-semibold">No car? Drive a PG Ride car</p>
            <p className="text-sm text-muted-foreground">Rent one of PG Ride's cars by the week and drive it on PG Ride.</p>
          </div>
          <Button size="sm" variant={open ? "outline" : "default"} onClick={() => setOpen((v) => !v)} data-testid="button-driver-rent-car">{open ? "Close" : "See cars"}</Button>
        </div>
        {open && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-muted-foreground">Collect<Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="input-fleet-from" /></label>
              <label className="text-xs text-muted-foreground">Weeks<Input type="number" min={1} max={offer?.maxWeeks ?? 12} value={weeks} onChange={(e) => setWeeks(e.target.value)} data-testid="input-fleet-weeks" /></label>
            </div>
            <RentalSavedCardPanel returnTo={fleetReturnPath()} role="driver" />
            {offer?.terms && <p className="text-xs text-muted-foreground">{offer.terms}</p>}
            {offer?.earningsAgreement && (
              <label className="flex items-start gap-2 text-xs" data-testid="label-fleet-rent-from-earnings">
                <input type="checkbox" className="mt-0.5" checked={fromEarnings} onChange={(e) => setFromEarnings(e.target.checked)} data-testid="checkbox-fleet-rent-from-earnings" />
                <span>{offer.earningsAgreement}</span>
              </label>
            )}
            {!offer && <Loader2 className="w-4 h-4 animate-spin" />}
            {offer && offer.cars.length === 0 && <p className="text-sm text-muted-foreground" data-testid="text-no-fleet-cars">No PG Ride car is free from then. Try another start.</p>}
            {offer?.cars.map((c) => {
              const consentLabel = driverRentConsentText({
                weeklyRent: c.weeklyRent,
                weeks: Number(weeks) || 1,
                fromEarnings,
              });
              const consented = !!consentByCar[c.id];
              return (
                <div key={c.id} className="border rounded-md p-3 space-y-2" data-testid={`row-fleet-offer-${c.id}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-sm">{c.year} {c.make} {c.model}</p>
                      <p className="text-xs text-muted-foreground">{c.color} · {c.seats} seats · {money(c.weeklyRent)} a week{c.pickupAddress ? ` · ${c.pickupAddress}` : ""}</p>
                    </div>
                    <Button
                      size="sm"
                      disabled={ask.isPending || gate !== "ready" || !consented}
                      onClick={() => ask.mutate(c.id)}
                      data-testid={`button-ask-fleet-car-${c.id}`}
                    >
                      Ask for it
                    </Button>
                  </div>
                  <label className="flex items-start gap-2 text-xs" data-testid={`label-fleet-payment-consent-${c.id}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={consented}
                      onChange={(e) => {
                        const on = e.target.checked;
                        setConsentByCar((prev) => ({ ...prev, [c.id]: on }));
                        setDraftCarId(on ? c.id : undefined);
                      }}
                      data-testid={`checkbox-fleet-payment-consent-${c.id}`}
                    />
                    <span data-testid={`text-fleet-payment-consent-${c.id}`}>{consentLabel}</span>
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
