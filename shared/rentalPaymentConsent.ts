/**
 * Rental payment visibility, consent and settlement wording (WO #11375).
 *
 * Design is approval-first: nothing is charged at request; at collection the
 * rental is charged and the deposit is held; on return evidenced extras come
 * from a partial capture of that hold (remainder released) or a fresh charge
 * beyond it. A Stripe refund applies only where money was actually captured.
 *
 * Pure rules only — no I/O. Server and UI both use these so the figures the
 * renter consents to are the figures charged, to the cent.
 */
import { money } from "./rental";
import {
  formatCardBrandLabel,
  formatCardExpiry,
  formatMaskedCardLine,
  type SavedCardSummary,
} from "./paymentMethodDisplay";

export type RentalPaymentGate =
  | "ready"
  | "payments_unconfigured"
  | "card_setup_unavailable"
  | "no_card"
  | "expired_card";

export type RentalRequestConsent = {
  accepted: true;
  rentalTotal: number;
  deposit: number;
  youngRenterFee: number;
  cardLast4?: string;
  cardBrand?: string;
  /** Client clock when the box was ticked; stored for the audit trail. */
  acceptedAt?: string;
};

export type DriverRentConsent = {
  accepted: true;
  weeklyRent: number;
  weeks: number;
  rentTotal: number;
  fromEarnings: boolean;
  cardLast4?: string;
  cardBrand?: string;
  acceptedAt?: string;
};

export type StoredPaymentConsent = {
  kind: "rental_request" | "driver_rent_request" | "collection" | "return_settlement";
  rentalTotal?: number;
  deposit?: number;
  youngRenterFee?: number;
  weeklyRent?: number;
  weeks?: number;
  rentTotal?: number;
  fromEarnings?: boolean;
  extrasTotal?: number;
  fromDeposit?: number;
  depositReleased?: number;
  beyondDeposit?: number;
  cardLast4?: string;
  cardBrand?: string;
  acceptedAt: string;
  actorId?: string;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Compare money to the cent (string or number inputs). */
export function amountsMatch(a: unknown, b: unknown): boolean {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return false;
  return Math.round(na * 100) === Math.round(nb * 100);
}

/** A card is expired after the last day of its expiry month (UTC). */
export function isCardExpired(expMonth: number, expYear: number, now: Date = new Date()): boolean {
  if (!Number.isFinite(expMonth) || !Number.isFinite(expYear) || expMonth < 1 || expMonth > 12 || expYear < 2000) {
    return true;
  }
  const end = new Date(Date.UTC(expYear, expMonth, 0, 23, 59, 59, 999));
  return now.getTime() > end.getTime();
}

export function defaultSavedCard(methods: SavedCardSummary[], defaultId?: string | null): SavedCardSummary | null {
  if (!methods.length) return null;
  return methods.find((m) => m.id === defaultId) ?? methods.find((m) => m.isDefault) ?? methods[0] ?? null;
}

export function rentalPaymentGate(input: {
  stripeEnabled: boolean;
  cardOnFileEnabled: boolean;
  hasCardOnFile: boolean;
  card: SavedCardSummary | null;
  now?: Date;
}): { gate: RentalPaymentGate; message: string } {
  if (!input.stripeEnabled) {
    return {
      gate: "payments_unconfigured",
      message: "Card payments are not set up on this deployment, so a rental cannot be requested. Nothing will be charged.",
    };
  }
  if (!input.cardOnFileEnabled) {
    return {
      gate: "card_setup_unavailable",
      message: "Card setup is unavailable right now. You cannot add or change a card from this app until it is restored. A saved card on file may still be used when one is present.",
    };
  }
  if (!input.hasCardOnFile && !input.card) {
    return {
      gate: "no_card",
      message: "Add a payment card first: the rental and the deposit go on your card at collection.",
    };
  }
  if (input.card && isCardExpired(input.card.expMonth, input.card.expYear, input.now)) {
    return {
      gate: "expired_card",
      message: `Your ${formatCardBrandLabel(input.card.brand)} ending ${input.card.last4} expired ${formatCardExpiry(input.card.expMonth, input.card.expYear)}. Add or choose another card before requesting.`,
    };
  }
  return { gate: "ready", message: "" };
}

export function requestConsentText(quote: { rentalTotal: unknown; deposit: unknown; youngRenterFee?: unknown }): string {
  const rental = money(quote.rentalTotal);
  const deposit = money(quote.deposit);
  const young = Number(quote.youngRenterFee ?? 0);
  const youngBit = young > 0 ? ` (including the young-renter fee of ${money(young)})` : "";
  return `I agree that at collection PG Ride will charge ${rental}${youngBit} to my saved card and hold a deposit of ${deposit} (not charged unless evidenced extras apply on return). Nothing is charged when I request.`;
}

export function driverRentConsentText(input: { weeklyRent: unknown; weeks: unknown; fromEarnings: boolean }): string {
  const weeks = Math.max(1, Math.round(Number(input.weeks) || 1));
  const weekly = Number(input.weeklyRent) || 0;
  const total = round2(weekly * weeks);
  const how = input.fromEarnings
    ? `from my PG Ride earnings first, then my card for any remainder`
    : `to my saved card`;
  return `I agree that when I collect the car PG Ride will charge the first week's rent of ${money(weekly)} ${how}, and each later week the same way, for ${weeks} week${weeks === 1 ? "" : "s"} (up to ${money(total)} if every week is taken from the card). Nothing is charged when I ask.`;
}

export function buildRequestConsent(
  quote: { rentalTotal: unknown; deposit: unknown; youngRenterFee?: unknown },
  card?: { last4?: string; brand?: string } | null,
  now: Date = new Date(),
): RentalRequestConsent {
  return {
    accepted: true,
    rentalTotal: round2(Number(quote.rentalTotal) || 0),
    deposit: round2(Number(quote.deposit) || 0),
    youngRenterFee: round2(Number(quote.youngRenterFee) || 0),
    ...(card?.last4 ? { cardLast4: String(card.last4).slice(-4) } : {}),
    ...(card?.brand ? { cardBrand: String(card.brand) } : {}),
    acceptedAt: now.toISOString(),
  };
}

export function buildDriverRentConsent(
  quote: { weeklyRent: unknown; weeks: unknown },
  fromEarnings: boolean,
  card?: { last4?: string; brand?: string } | null,
  now: Date = new Date(),
): DriverRentConsent {
  const weeks = Math.max(1, Math.round(Number(quote.weeks) || 1));
  const weeklyRent = round2(Number(quote.weeklyRent) || 0);
  return {
    accepted: true,
    weeklyRent,
    weeks,
    rentTotal: round2(weeklyRent * weeks),
    fromEarnings: !!fromEarnings,
    ...(card?.last4 ? { cardLast4: String(card.last4).slice(-4) } : {}),
    ...(card?.brand ? { cardBrand: String(card.brand) } : {}),
    acceptedAt: now.toISOString(),
  };
}

/** Validate the renter's consent against the server's quote. Returns an error string or null. */
export function validateRequestConsent(
  raw: unknown,
  quote: { rentalTotal: unknown; deposit: unknown; youngRenterFee?: unknown },
): string | null {
  if (!raw || typeof raw !== "object") {
    return "Confirm the rental charge and deposit hold on your saved card before requesting.";
  }
  const c = raw as Record<string, unknown>;
  if (c.accepted !== true) {
    return "Confirm the rental charge and deposit hold on your saved card before requesting.";
  }
  if (!amountsMatch(c.rentalTotal, quote.rentalTotal)) {
    return `Consent must name the rental charge of ${money(quote.rentalTotal)} exactly. Refresh the quote and try again.`;
  }
  if (!amountsMatch(c.deposit, quote.deposit)) {
    return `Consent must name the deposit hold of ${money(quote.deposit)} exactly. Refresh the quote and try again.`;
  }
  const young = Number(quote.youngRenterFee ?? 0);
  if (!amountsMatch(c.youngRenterFee ?? 0, young)) {
    return `Consent must name the young-renter fee of ${money(young)} exactly. Refresh the quote and try again.`;
  }
  return null;
}

export function validateDriverRentConsent(
  raw: unknown,
  quote: { weeklyRent: unknown; weeks: unknown },
  fromEarnings: boolean,
): string | null {
  if (!raw || typeof raw !== "object") {
    return "Confirm the weekly rent that will be charged to your card (or earnings) before asking for the car.";
  }
  const c = raw as Record<string, unknown>;
  if (c.accepted !== true) {
    return "Confirm the weekly rent that will be charged to your card (or earnings) before asking for the car.";
  }
  const weeks = Math.max(1, Math.round(Number(quote.weeks) || 1));
  const weekly = round2(Number(quote.weeklyRent) || 0);
  const total = round2(weekly * weeks);
  if (!amountsMatch(c.weeklyRent, weekly)) {
    return `Consent must name the weekly rent of ${money(weekly)} exactly.`;
  }
  if (Math.round(Number(c.weeks) || 0) !== weeks) {
    return `Consent must name ${weeks} week${weeks === 1 ? "" : "s"} exactly.`;
  }
  if (!amountsMatch(c.rentTotal, total)) {
    return `Consent must name the rent total of ${money(total)} exactly.`;
  }
  if (!!c.fromEarnings !== !!fromEarnings) {
    return "Consent must match whether rent comes from earnings first.";
  }
  return null;
}

export function storeRequestConsent(consent: RentalRequestConsent, now: Date = new Date()): StoredPaymentConsent {
  return {
    kind: "rental_request",
    rentalTotal: consent.rentalTotal,
    deposit: consent.deposit,
    youngRenterFee: consent.youngRenterFee,
    cardLast4: consent.cardLast4,
    cardBrand: consent.cardBrand,
    acceptedAt: consent.acceptedAt || now.toISOString(),
  };
}

export function storeDriverRentConsent(consent: DriverRentConsent, now: Date = new Date()): StoredPaymentConsent {
  return {
    kind: "driver_rent_request",
    weeklyRent: consent.weeklyRent,
    weeks: consent.weeks,
    rentTotal: consent.rentTotal,
    fromEarnings: consent.fromEarnings,
    cardLast4: consent.cardLast4,
    cardBrand: consent.cardBrand,
    acceptedAt: consent.acceptedAt || now.toISOString(),
  };
}

export function storeCollectionConsent(
  booking: { rentalTotal: unknown; deposit: unknown; youngRenterFee?: unknown },
  actorId: string,
  now: Date = new Date(),
): StoredPaymentConsent {
  return {
    kind: "collection",
    rentalTotal: round2(Number(booking.rentalTotal) || 0),
    deposit: round2(Number(booking.deposit) || 0),
    youngRenterFee: round2(Number(booking.youngRenterFee) || 0),
    acceptedAt: now.toISOString(),
    actorId,
  };
}

/**
 * Words for deposit settlement. An uncaptured hold is released/cancelled, or
 * partially captured for evidenced extras with the remainder released — that
 * is not a refund. A refund applies only where money was actually charged.
 */
export function describeDepositSettlement(input: {
  deposit: unknown;
  fromDeposit?: unknown;
  depositReleased?: unknown;
  beyondDeposit?: unknown;
  extrasTotal?: unknown;
  /** Did Stripe actually capture any of the hold? */
  holdCaptured?: boolean;
  /** Was the uncaptured hold cancelled/released? */
  holdReleased?: boolean;
}): { summary: string; holdAction: "released" | "partially_captured" | "none"; chargedBeyond: string | null } {
  const deposit = round2(Number(input.deposit) || 0);
  const fromDeposit = round2(Number(input.fromDeposit) || 0);
  const released = round2(Number(input.depositReleased) ?? Math.max(0, deposit - fromDeposit));
  const beyond = round2(Number(input.beyondDeposit) || 0);
  const extras = round2(Number(input.extrasTotal) || fromDeposit + beyond);

  if (deposit <= 0) {
    return {
      summary: beyond > 0
        ? `No deposit was held. Extras ${money(extras)} charged to the card.`
        : "No deposit was held.",
      holdAction: "none",
      chargedBeyond: beyond > 0 ? money(beyond) : null,
    };
  }

  if (fromDeposit <= 0) {
    return {
      summary: `Deposit hold ${money(deposit)} released in full (not a refund).${beyond > 0 ? ` Extras ${money(beyond)} charged to the card.` : ""}`,
      holdAction: "released",
      chargedBeyond: beyond > 0 ? money(beyond) : null,
    };
  }

  return {
    summary: `Deposit hold: ${money(fromDeposit)} captured for evidenced extras; ${money(released)} released (not a refund).${beyond > 0 ? ` A further ${money(beyond)} charged to the card beyond the deposit.` : ""}`,
    holdAction: "partially_captured",
    chargedBeyond: beyond > 0 ? money(beyond) : null,
  };
}

/** Renter-facing line for a closed/returned rental's money. */
export function renterSettlementLine(settlement: Record<string, number> | null | undefined, deposit: unknown): string {
  if (!settlement) return "";
  const d = describeDepositSettlement({
    deposit,
    fromDeposit: settlement.fromDeposit,
    depositReleased: settlement.depositReleased,
    beyondDeposit: settlement.beyondDeposit,
    extrasTotal: settlement.extrasTotal,
  });
  return `Extras ${money(settlement.extrasTotal ?? 0)}. ${d.summary}`;
}

/**
 * Recovery copy when a collection or settlement failed. Points the renter at
 * Profile / card setup; the car is never handed over unprotected.
 */
export function paymentRecoveryMessage(paymentStatus: string | null | undefined, paymentError: string | null | undefined): string | null {
  const err = String(paymentError ?? "").trim();
  const status = String(paymentStatus ?? "");
  if (!err && status !== "failed") return null;
  if (/Deposit hold declined/i.test(err)) {
    return `${err} Update your card in Payment Methods, then ask PG Ride to try collection again. The rental charge may already be on the card; cancel for a refund of that charge if you are not collecting.`;
  }
  if (/Rental charge declined/i.test(err) || /could not be charged/i.test(err)) {
    return `${err || "The rental could not be charged."} Update your card in Payment Methods, then ask PG Ride to try collection again. The car was not handed over.`;
  }
  if (/Settlement failed/i.test(err)) {
    return `${err} Update your card if needed; PG Ride retries the settlement from Admin. The car is already back.`;
  }
  if (status === "failed" || err) {
    return `${err || "A payment step failed."} Update your card in Payment Methods if it has changed, then contact PG Ride.`;
  }
  return null;
}

/** Masked line for a saved card panel (brand · •••• 4242 · exp). */
export function savedCardCaption(card: SavedCardSummary): string {
  return `${formatCardBrandLabel(card.brand)} · ${formatMaskedCardLine(card.last4)} · exp ${formatCardExpiry(card.expMonth, card.expYear)}`;
}

export function collectionConfirmText(booking: { rentalTotal: unknown; deposit: unknown; youngRenterFee?: unknown }): string {
  const young = Number(booking.youngRenterFee ?? 0);
  const youngBit = young > 0 ? ` (incl. young-renter fee ${money(young)})` : "";
  return `Charge rental ${money(booking.rentalTotal)}${youngBit} and hold deposit ${money(booking.deposit)} on the renter's saved card, then hand the car over.`;
}
