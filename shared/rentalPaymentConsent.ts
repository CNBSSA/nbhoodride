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
  | "payments_outage"
  | "no_card"
  | "expired_card"
  | "no_chargeable_card";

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

/**
 * Fresh consent for a returned rental whose settlement is still open
 * (WO #11375 cure 4). Names the exact extras still chargeable — not the
 * original rental/deposit quote.
 */
export type SettlementRecoveryConsent = {
  accepted: true;
  extrasTotal: number;
  fromDeposit: number;
  depositReleased: number;
  /** Still owed on the card beyond the deposit hold. */
  beyondDeposit: number;
  cardLast4?: string;
  cardBrand?: string;
  acceptedAt?: string;
};

/**
 * Fresh consent for an ended driver assignment that still owes a return /
 * damage charge (WO #11375 cure 4). Names the exact owed total and the
 * earnings/card split that will be taken — not the weekly rent quote.
 */
export type DriverReturnConsent = {
  accepted: true;
  damageAmount: number;
  lateCharge: number;
  owedTotal: number;
  fromEarnings: number;
  fromCard: number;
  cardLast4?: string;
  cardBrand?: string;
  acceptedAt?: string;
};

export type StoredPaymentConsent = {
  kind: "rental_request" | "driver_rent_request" | "collection" | "return_settlement" | "driver_return";
  rentalTotal?: number;
  deposit?: number;
  youngRenterFee?: number;
  weeklyRent?: number;
  weeks?: number;
  rentTotal?: number;
  fromEarnings?: boolean | number;
  extrasTotal?: number;
  fromDeposit?: number;
  depositReleased?: number;
  beyondDeposit?: number;
  damageAmount?: number;
  lateCharge?: number;
  owedTotal?: number;
  fromCard?: number;
  /** Server-stamped masked identity of the card that will be / was charged. */
  cardLast4?: string;
  cardBrand?: string;
  /** Server-stamped Stripe payment method id (shown = consented = charged). */
  paymentMethodId?: string;
  /** Server clock when consent / the desk record was written — never the client's. */
  acceptedAt: string;
  /** Desk actor for collection/return records — never a stand-in for renter consent. */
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

/**
 * Profile / CardSetup: prefer the caller's preferred id, else Stripe default /
 * first. Rental UI must NOT use this fallback — use chargeableSavedCard.
 */
export function defaultSavedCard(methods: SavedCardSummary[], preferredId?: string | null): SavedCardSummary | null {
  if (!methods.length) return null;
  if (preferredId) {
    const preferred = methods.find((m) => m.id === preferredId);
    if (preferred) return preferred;
  }
  return methods.find((m) => m.isDefault) ?? methods[0] ?? null;
}

/**
 * Rental shown = chargeable (WO #11375 cure 2): only the exact preferred id
 * when it is in the list. No Stripe-default / first-method fallback.
 */
export function chargeableSavedCard(
  methods: SavedCardSummary[],
  chargeablePaymentMethodId?: string | null,
  chargeableCard?: SavedCardSummary | null,
): SavedCardSummary | null {
  if (chargeableCard && (!chargeablePaymentMethodId || chargeableCard.id === chargeablePaymentMethodId)) {
    return chargeableCard;
  }
  if (!chargeablePaymentMethodId) return null;
  return methods.find((m) => m.id === chargeablePaymentMethodId) ?? null;
}

export function rentalPaymentGate(input: {
  /** Secret present — server can charge a saved card. */
  stripeEnabled: boolean;
  /** Client publishable key / setup path available — add/change card in-app. */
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
  // A valid saved card stays usable even when add/change (client key) is down.
  const usable =
    !!input.card && !isCardExpired(input.card.expMonth, input.card.expYear, input.now);
  if (usable) {
    return { gate: "ready", message: "" };
  }
  if (!input.cardOnFileEnabled) {
    return {
      gate: "card_setup_unavailable",
      message: "Card setup is unavailable right now. You cannot add or change a card from this app until it is restored.",
    };
  }
  if (!input.hasCardOnFile && !input.card) {
    return {
      gate: "no_card",
      message: "Add a payment card first: the rental and the deposit go on your card at collection.",
    };
  }
  // Methods exist but none is the exact chargeable id (preferred missing from list).
  if (!input.card && input.hasCardOnFile) {
    return {
      gate: "no_chargeable_card",
      message: "Choose a payment card in Payment Methods: the rental charges only the card marked for charges, not another card on the account.",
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

/**
 * Persist renter consent. Amounts come from the validated consent object
 * (already matched to the server quote); masked card identity and timestamp
 * are always server-stamped — client last4/brand/time are never trusted.
 */
export function storeRequestConsent(
  consent: RentalRequestConsent,
  now: Date = new Date(),
  serverCard?: { last4?: string; brand?: string; paymentMethodId?: string } | null,
): StoredPaymentConsent {
  return {
    kind: "rental_request",
    rentalTotal: consent.rentalTotal,
    deposit: consent.deposit,
    youngRenterFee: consent.youngRenterFee,
    ...(serverCard?.last4 ? { cardLast4: String(serverCard.last4).slice(-4) } : {}),
    ...(serverCard?.brand ? { cardBrand: String(serverCard.brand) } : {}),
    ...(serverCard?.paymentMethodId ? { paymentMethodId: String(serverCard.paymentMethodId) } : {}),
    acceptedAt: now.toISOString(),
  };
}

export function storeDriverRentConsent(
  consent: DriverRentConsent,
  now: Date = new Date(),
  serverCard?: { last4?: string; brand?: string; paymentMethodId?: string } | null,
): StoredPaymentConsent {
  return {
    kind: "driver_rent_request",
    weeklyRent: consent.weeklyRent,
    weeks: consent.weeks,
    rentTotal: consent.rentTotal,
    fromEarnings: consent.fromEarnings,
    ...(serverCard?.last4 ? { cardLast4: String(serverCard.last4).slice(-4) } : {}),
    ...(serverCard?.brand ? { cardBrand: String(serverCard.brand) } : {}),
    ...(serverCard?.paymentMethodId ? { paymentMethodId: String(serverCard.paymentMethodId) } : {}),
    acceptedAt: now.toISOString(),
  };
}

/** Settlement figures a returned booking still needs consent for (cure 4). */
export type SettlementStillOwed = {
  extrasTotal: number;
  fromDeposit: number;
  depositReleased: number;
  beyondDeposit: number;
};

export function settlementStillOwed(
  settlement: Record<string, unknown> | null | undefined,
  deposit: unknown,
): SettlementStillOwed {
  const extrasTotal = round2(Number(settlement?.extrasTotal) || 0);
  const fromDeposit = round2(Number(settlement?.fromDeposit) || 0);
  const beyondDeposit = round2(Number(settlement?.beyondDeposit) || 0);
  const depositN = round2(Number(deposit) || 0);
  const depositReleased = settlement?.depositReleased != null
    ? round2(Number(settlement.depositReleased) || 0)
    : round2(Math.max(0, depositN - fromDeposit));
  return { extrasTotal, fromDeposit, depositReleased, beyondDeposit };
}

export function settlementRecoveryConsentText(owed: SettlementStillOwed): string {
  const holdBit = owed.fromDeposit > 0
    ? `${money(owed.fromDeposit)} captured from the deposit hold, ${money(owed.depositReleased)} released (not a refund)`
    : `deposit hold ${money(owed.depositReleased)} released in full (not a refund)`;
  if (owed.beyondDeposit > 0) {
    return `I agree that PG Ride will charge the remaining ${money(owed.beyondDeposit)} for evidenced extras (${money(owed.extrasTotal)} total; ${holdBit}) to my saved card.`;
  }
  return `I agree the settlement figures for evidenced extras (${money(owed.extrasTotal)} total; ${holdBit}) on my saved card. Nothing further is charged beyond the deposit.`;
}

export function buildSettlementRecoveryConsent(
  owed: SettlementStillOwed,
  card?: { last4?: string; brand?: string } | null,
  now: Date = new Date(),
): SettlementRecoveryConsent {
  return {
    accepted: true,
    extrasTotal: owed.extrasTotal,
    fromDeposit: owed.fromDeposit,
    depositReleased: owed.depositReleased,
    beyondDeposit: owed.beyondDeposit,
    ...(card?.last4 ? { cardLast4: String(card.last4).slice(-4) } : {}),
    ...(card?.brand ? { cardBrand: String(card.brand) } : {}),
    acceptedAt: now.toISOString(),
  };
}

export function validateSettlementRecoveryConsent(
  raw: unknown,
  owed: SettlementStillOwed,
): string | null {
  if (!raw || typeof raw !== "object") {
    return "Confirm the exact extras still owed on your saved card before continuing.";
  }
  const c = raw as Record<string, unknown>;
  if (c.accepted !== true) {
    return "Confirm the exact extras still owed on your saved card before continuing.";
  }
  if (!amountsMatch(c.extrasTotal, owed.extrasTotal)) {
    return `Consent must name the extras total of ${money(owed.extrasTotal)} exactly.`;
  }
  if (!amountsMatch(c.fromDeposit, owed.fromDeposit)) {
    return `Consent must name ${money(owed.fromDeposit)} captured from the deposit exactly.`;
  }
  if (!amountsMatch(c.depositReleased, owed.depositReleased)) {
    return `Consent must name ${money(owed.depositReleased)} released from the deposit exactly.`;
  }
  if (!amountsMatch(c.beyondDeposit, owed.beyondDeposit)) {
    return `Consent must name the remaining card charge of ${money(owed.beyondDeposit)} exactly.`;
  }
  return null;
}

export function storeSettlementRecoveryConsent(
  consent: SettlementRecoveryConsent,
  now: Date = new Date(),
  serverCard?: { last4?: string; brand?: string; paymentMethodId?: string } | null,
): StoredPaymentConsent {
  return {
    kind: "return_settlement",
    extrasTotal: consent.extrasTotal,
    fromDeposit: consent.fromDeposit,
    depositReleased: consent.depositReleased,
    beyondDeposit: consent.beyondDeposit,
    ...(serverCard?.last4 ? { cardLast4: String(serverCard.last4).slice(-4) } : {}),
    ...(serverCard?.brand ? { cardBrand: String(serverCard.brand) } : {}),
    ...(serverCard?.paymentMethodId ? { paymentMethodId: String(serverCard.paymentMethodId) } : {}),
    acceptedAt: now.toISOString(),
  };
}

/** Driver return/damage figures still chargeable (cure 4). */
export type DriverReturnStillOwed = {
  damageAmount: number;
  lateCharge: number;
  owedTotal: number;
  fromEarnings: number;
  fromCard: number;
};

/**
 * What is still chargeable on an ended assignment. Earnings already taken
 * reduce the card remainder; when earnings covered everything and no card
 * charge remains, fullySettled is true even without a damageIntentId.
 */
export function driverReturnStillOwed(
  a: {
    damageAmount?: unknown;
    lateCharge?: unknown;
    returnFromEarnings?: unknown;
    damageIntentId?: unknown;
  },
  /** Planned earnings take when none has been taken yet (balance-aware). */
  plannedFromEarnings: number = 0,
): DriverReturnStillOwed & { fullySettled: boolean; cardRemainder: number } {
  const damageAmount = round2(Number(a.damageAmount ?? 0) || 0);
  const lateCharge = round2(Number(a.lateCharge ?? 0) || 0);
  const owedTotal = round2(damageAmount + lateCharge);
  const taken = a.returnFromEarnings == null || a.returnFromEarnings === ""
    ? null
    : round2(Number(a.returnFromEarnings) || 0);
  const fromEarnings = taken !== null ? taken : round2(Math.min(owedTotal, Math.max(0, plannedFromEarnings)));
  const fromCard = round2(Math.max(0, owedTotal - fromEarnings));
  const fullySettled = owedTotal <= 0
    || !!a.damageIntentId
    || (taken !== null && fromCard <= 0);
  return {
    damageAmount,
    lateCharge,
    owedTotal,
    fromEarnings,
    fromCard,
    fullySettled,
    cardRemainder: fromCard,
  };
}

export function driverReturnConsentText(owed: DriverReturnStillOwed): string {
  const parts: string[] = [];
  if (owed.damageAmount > 0) parts.push(`damage ${money(owed.damageAmount)}`);
  if (owed.lateCharge > 0) parts.push(`late fee ${money(owed.lateCharge)}`);
  const named = parts.length ? parts.join(" + ") : money(owed.owedTotal);
  if (owed.fromEarnings > 0 && owed.fromCard > 0) {
    return `I agree that PG Ride will take ${money(owed.fromEarnings)} from my earnings and charge ${money(owed.fromCard)} to my saved card for the return (${named}; total ${money(owed.owedTotal)}).`;
  }
  if (owed.fromEarnings > 0 && owed.fromCard <= 0) {
    return `I agree that PG Ride will take ${money(owed.fromEarnings)} from my earnings for the return (${named}; total ${money(owed.owedTotal)}). Nothing further is charged to my card.`;
  }
  return `I agree that PG Ride will charge ${money(owed.fromCard)} to my saved card for the return (${named}; total ${money(owed.owedTotal)}).`;
}

export function buildDriverReturnConsent(
  owed: DriverReturnStillOwed,
  card?: { last4?: string; brand?: string } | null,
  now: Date = new Date(),
): DriverReturnConsent {
  return {
    accepted: true,
    damageAmount: owed.damageAmount,
    lateCharge: owed.lateCharge,
    owedTotal: owed.owedTotal,
    fromEarnings: owed.fromEarnings,
    fromCard: owed.fromCard,
    ...(card?.last4 ? { cardLast4: String(card.last4).slice(-4) } : {}),
    ...(card?.brand ? { cardBrand: String(card.brand) } : {}),
    acceptedAt: now.toISOString(),
  };
}

export function validateDriverReturnConsent(
  raw: unknown,
  owed: DriverReturnStillOwed,
): string | null {
  if (!raw || typeof raw !== "object") {
    return "Confirm the exact return charge still owed before continuing.";
  }
  const c = raw as Record<string, unknown>;
  if (c.accepted !== true) {
    return "Confirm the exact return charge still owed before continuing.";
  }
  if (!amountsMatch(c.damageAmount, owed.damageAmount)) {
    return `Consent must name the damage of ${money(owed.damageAmount)} exactly.`;
  }
  if (!amountsMatch(c.lateCharge, owed.lateCharge)) {
    return `Consent must name the late fee of ${money(owed.lateCharge)} exactly.`;
  }
  if (!amountsMatch(c.owedTotal, owed.owedTotal)) {
    return `Consent must name the return total of ${money(owed.owedTotal)} exactly.`;
  }
  if (!amountsMatch(c.fromEarnings, owed.fromEarnings)) {
    return `Consent must name ${money(owed.fromEarnings)} from earnings exactly.`;
  }
  if (!amountsMatch(c.fromCard, owed.fromCard)) {
    return `Consent must name the card charge of ${money(owed.fromCard)} exactly.`;
  }
  return null;
}

export function storeDriverReturnConsent(
  consent: DriverReturnConsent,
  now: Date = new Date(),
  serverCard?: { last4?: string; brand?: string; paymentMethodId?: string } | null,
): StoredPaymentConsent {
  return {
    kind: "driver_return",
    damageAmount: consent.damageAmount,
    lateCharge: consent.lateCharge,
    owedTotal: consent.owedTotal,
    fromEarnings: consent.fromEarnings,
    fromCard: consent.fromCard,
    ...(serverCard?.last4 ? { cardLast4: String(serverCard.last4).slice(-4) } : {}),
    ...(serverCard?.brand ? { cardBrand: String(serverCard.brand) } : {}),
    ...(serverCard?.paymentMethodId ? { paymentMethodId: String(serverCard.paymentMethodId) } : {}),
    acceptedAt: now.toISOString(),
  };
}

/**
 * Desk collection record — amounts the desk charged/held. This is never
 * renter consent (legacy bookings may have this without a renter paymentConsent).
 */
export function storeCollectionConsent(
  booking: { rentalTotal: unknown; deposit: unknown; youngRenterFee?: unknown },
  actorId: string,
  now: Date = new Date(),
  serverCard?: { last4?: string; brand?: string; paymentMethodId?: string } | null,
): StoredPaymentConsent {
  return {
    kind: "collection",
    rentalTotal: round2(Number(booking.rentalTotal) || 0),
    deposit: round2(Number(booking.deposit) || 0),
    youngRenterFee: round2(Number(booking.youngRenterFee) || 0),
    ...(serverCard?.last4 ? { cardLast4: String(serverCard.last4).slice(-4) } : {}),
    ...(serverCard?.brand ? { cardBrand: String(serverCard.brand) } : {}),
    ...(serverCard?.paymentMethodId ? { paymentMethodId: String(serverCard.paymentMethodId) } : {}),
    acceptedAt: now.toISOString(),
    actorId,
  };
}

/** Admin/desk caption: never call a collection record "renter consent". */
export function deskCollectionRecordCaption(consent: StoredPaymentConsent | null | undefined): string | null {
  if (!consent || consent.kind !== "collection") return null;
  const young = Number(consent.youngRenterFee ?? 0);
  const youngBit = young > 0 ? ` (incl. young-renter fee ${money(young)})` : "";
  return `Desk collection record (not renter consent): charged ${money(consent.rentalTotal)}${youngBit}, deposit hold ${money(consent.deposit)}${consent.cardLast4 ? ` on •••• ${consent.cardLast4}` : ""}.`;
}

export function renterConsentCaption(consent: StoredPaymentConsent | null | undefined): string | null {
  if (!consent) return null;
  if (consent.kind === "driver_rent_request") {
    return `Driver payment consent: ${money(consent.weeklyRent)} × ${consent.weeks} week${consent.weeks === 1 ? "" : "s"} (up to ${money(consent.rentTotal)})${consent.cardLast4 ? ` · •••• ${consent.cardLast4}` : ""}.`;
  }
  if (consent.kind === "rental_request") {
    return `Renter payment consent: rental ${money(consent.rentalTotal)}, deposit hold ${money(consent.deposit)}${consent.cardLast4 ? ` · •••• ${consent.cardLast4}` : ""}.`;
  }
  if (consent.kind === "return_settlement") {
    return `Settlement recovery consent: extras ${money(consent.extrasTotal)}, from deposit ${money(consent.fromDeposit)}, released ${money(consent.depositReleased)}, still owed on card ${money(consent.beyondDeposit)}${consent.cardLast4 ? ` · •••• ${consent.cardLast4}` : ""}.`;
  }
  if (consent.kind === "driver_return") {
    return `Driver return consent: total ${money(consent.owedTotal)} (${money(consent.fromEarnings)} earnings + ${money(consent.fromCard)} card)${consent.cardLast4 ? ` · •••• ${consent.cardLast4}` : ""}.`;
  }
  return null;
}

/** Confirm-card button label: masked card + exact still-owed amount (cure 4). */
export function confirmCardButtonLabel(
  card: { last4?: string; brand?: string } | null | undefined,
  stillOwedOnCard: unknown,
): string {
  const amount = money(stillOwedOnCard);
  const last4 = card?.last4 ? String(card.last4).slice(-4) : "";
  const brand = card?.brand ? formatCardBrandLabel(card.brand) : "card";
  if (last4) return `Confirm ${brand} •••• ${last4} for ${amount}`;
  return `Confirm card for ${amount}`;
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
  if (/saved card changed since you consented/i.test(err) || /Confirm the rental charge and deposit hold again/i.test(err) || /Confirm the weekly rent again/i.test(err)) {
    return `${err} After you choose the card in Payment Methods, tap Confirm card here so the charge uses the card you agreed to.`;
  }
  if (/Deposit hold declined/i.test(err)) {
    return `${err} Update your card in Payment Methods, confirm the new card on this rental if it changed, then ask PG Ride to try collection again. The rental charge may already be on the card; cancel for a refund of that charge if you are not collecting.`;
  }
  if (/Rental charge declined/i.test(err) || /could not be charged/i.test(err)) {
    return `${err || "The rental could not be charged."} Update your card in Payment Methods, confirm the new card on this rental if it changed, then ask PG Ride to try collection again. The car was not handed over.`;
  }
  if (/Settlement failed/i.test(err)) {
    return `${err} Update your card if needed, confirm it here (Confirm card) if it changed, then PG Ride retries the settlement from Admin. The car is already back.`;
  }
  if (/Return charge failed/i.test(err)) {
    return `${err} Update your card if needed, confirm it here if it changed, then PG Ride retries the return charge from Admin.`;
  }
  if (status === "failed" || status === "due" || err) {
    return `${err || "A payment step failed."} Update your card in Payment Methods if it has changed, confirm it here if asked, then contact PG Ride.`;
  }
  return null;
}

/** True when My rentals / fleet card should offer "Confirm card" (fresh consent) for this error. */
export function needsFreshPaymentConsent(paymentError: string | null | undefined): boolean {
  const err = String(paymentError ?? "");
  return /saved card changed since you consented/i.test(err)
    || /Confirm the rental charge and deposit hold again/i.test(err)
    || /Confirm the weekly rent again/i.test(err)
    || /Rental charge declined/i.test(err)
    || /Deposit hold declined/i.test(err)
    || /Settlement failed/i.test(err)
    || /Return charge failed/i.test(err);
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
