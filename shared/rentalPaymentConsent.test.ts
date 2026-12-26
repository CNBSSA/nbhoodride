import { describe, it, expect } from "vitest";
import {
  amountsMatch,
  buildDriverRentConsent,
  buildDriverReturnConsent,
  buildRequestConsent,
  buildSettlementRecoveryConsent,
  collectionConfirmText,
  confirmCardButtonLabel,
  describeDepositSettlement,
  driverRentConsentText,
  driverReturnConsentText,
  driverReturnStillOwed,
  isCardExpired,
  paymentRecoveryMessage,
  rentalPaymentGate,
  requestConsentText,
  renterConsentCaption,
  renterSettlementLine,
  savedCardCaption,
  settlementRecoveryConsentText,
  settlementStillOwed,
  storeDriverReturnConsent,
  storeSettlementRecoveryConsent,
  validateDriverRentConsent,
  validateDriverReturnConsent,
  validateRequestConsent,
  validateSettlementRecoveryConsent,
} from "./rentalPaymentConsent";

describe("amountsMatch", () => {
  it("matches to the cent across string and number", () => {
    expect(amountsMatch(135, "135.00")).toBe(true);
    expect(amountsMatch(135.005, 135.01)).toBe(true);
    expect(amountsMatch(135, 135.01)).toBe(false);
  });
});

describe("isCardExpired", () => {
  it("treats the expiry month as still valid through its last day", () => {
    expect(isCardExpired(12, 2026, new Date("2026-12-15T12:00:00Z"))).toBe(false);
    expect(isCardExpired(11, 2026, new Date("2026-12-01T00:00:00Z"))).toBe(true);
    expect(isCardExpired(0, 2026, new Date("2026-01-01T00:00:00Z"))).toBe(true);
  });
});

describe("rentalPaymentGate", () => {
  const card = { id: "pm_1", brand: "visa", last4: "4242", expMonth: 12, expYear: 2030, isDefault: true };
  it("refuses when payments are unconfigured (secret absent)", () => {
    expect(rentalPaymentGate({ stripeEnabled: false, cardOnFileEnabled: true, hasCardOnFile: true, card }).gate).toBe("payments_unconfigured");
  });
  it("keeps a valid saved card usable when setup (client key) is unavailable", () => {
    expect(rentalPaymentGate({ stripeEnabled: true, cardOnFileEnabled: false, hasCardOnFile: true, card }).gate).toBe("ready");
  });
  it("names card setup unavailable when there is no usable card and setup is off", () => {
    expect(rentalPaymentGate({ stripeEnabled: true, cardOnFileEnabled: false, hasCardOnFile: false, card: null }).gate).toBe("card_setup_unavailable");
  });
  it("refuses with no card when setup is available", () => {
    expect(rentalPaymentGate({ stripeEnabled: true, cardOnFileEnabled: true, hasCardOnFile: false, card: null }).gate).toBe("no_card");
  });
  it("refuses an expired card", () => {
    const expired = { ...card, expMonth: 1, expYear: 2020 };
    expect(rentalPaymentGate({ stripeEnabled: true, cardOnFileEnabled: true, hasCardOnFile: true, card: expired, now: new Date("2026-12-15") }).gate).toBe("expired_card");
  });
  it("is ready with a live saved card", () => {
    expect(rentalPaymentGate({ stripeEnabled: true, cardOnFileEnabled: true, hasCardOnFile: true, card }).gate).toBe("ready");
  });
});

describe("defaultSavedCard prefers the charged id", () => {
  const a = { id: "pm_a", brand: "visa", last4: "1111", expMonth: 1, expYear: 2030, isDefault: true };
  const b = { id: "pm_b", brand: "mastercard", last4: "4242", expMonth: 12, expYear: 2030, isDefault: false };
  it("picks preferred (users.stripePaymentMethodId) over Stripe default", async () => {
    const { defaultSavedCard } = await import("./rentalPaymentConsent");
    expect(defaultSavedCard([a, b], "pm_b")?.id).toBe("pm_b");
    expect(defaultSavedCard([a, b], null)?.id).toBe("pm_a");
  });
});

describe("chargeableSavedCard — rental shown = chargeable (no fallback)", () => {
  const a = { id: "pm_a", brand: "visa", last4: "1111", expMonth: 1, expYear: 2030, isDefault: true };
  const b = { id: "pm_b", brand: "mastercard", last4: "4242", expMonth: 12, expYear: 2030, isDefault: false };
  it("returns only the exact chargeable id", async () => {
    const { chargeableSavedCard } = await import("./rentalPaymentConsent");
    expect(chargeableSavedCard([a, b], "pm_b")?.id).toBe("pm_b");
    expect(chargeableSavedCard([a, b], null)).toBeNull();
    expect(chargeableSavedCard([a, b], "pm_missing")).toBeNull();
  });
  it("gates no_chargeable_card when methods exist but chargeable is null", () => {
    expect(rentalPaymentGate({
      stripeEnabled: true, cardOnFileEnabled: true, hasCardOnFile: true, card: null,
    }).gate).toBe("no_chargeable_card");
  });
});

describe("request consent — exact figures to the cent", () => {
  const quote = { rentalTotal: 135, deposit: 150, youngRenterFee: 0 };
  it("builds consent naming the quote amounts", () => {
    const c = buildRequestConsent(quote, { last4: "4242", brand: "visa" }, new Date("2026-12-15T04:00:00Z"));
    expect(c).toMatchObject({ accepted: true, rentalTotal: 135, deposit: 150, youngRenterFee: 0, cardLast4: "4242" });
    expect(validateRequestConsent(c, quote)).toBeNull();
  });
  it("refuses missing consent", () => {
    expect(validateRequestConsent(undefined, quote)).toMatch(/Confirm the rental charge/);
  });
  it("refuses a tampered rental total", () => {
    const c = buildRequestConsent(quote);
    expect(validateRequestConsent({ ...c, rentalTotal: 1 }, quote)).toMatch(/135\.00/);
  });
  it("refuses a tampered deposit", () => {
    const c = buildRequestConsent(quote);
    expect(validateRequestConsent({ ...c, deposit: 99 }, quote)).toMatch(/150\.00/);
  });
  it("requires the young-renter fee to the cent when present", () => {
    const young = { rentalTotal: 130, deposit: 250, youngRenterFee: 50 };
    const c = buildRequestConsent(young);
    expect(validateRequestConsent({ ...c, youngRenterFee: 0 }, young)).toMatch(/50\.00/);
    expect(validateRequestConsent(c, young)).toBeNull();
  });
  it("states the consent sentence with exact money", () => {
    expect(requestConsentText(quote)).toContain("$135.00");
    expect(requestConsentText(quote)).toContain("$150.00");
    expect(requestConsentText({ ...quote, youngRenterFee: 50 })).toContain("$50.00");
  });
});

describe("driver rent consent", () => {
  const quote = { weeklyRent: 260, weeks: 2 };
  it("names weekly rent, weeks and total to the cent", () => {
    const c = buildDriverRentConsent(quote, false, { last4: "1111" });
    expect(c.rentTotal).toBe(520);
    expect(validateDriverRentConsent(c, quote, false)).toBeNull();
    expect(validateDriverRentConsent({ ...c, rentTotal: 519.99 }, quote, false)).toMatch(/520\.00/);
    expect(validateDriverRentConsent({ ...c, fromEarnings: true }, quote, false)).toMatch(/earnings/);
  });
  it("states earnings-first wording when chosen", () => {
    expect(driverRentConsentText({ weeklyRent: 260, weeks: 2, fromEarnings: true })).toMatch(/earnings first/);
  });
});

describe("deposit settlement wording — release vs refund", () => {
  it("calls a full uncaptured release a release, not a refund", () => {
    const d = describeDepositSettlement({ deposit: 150, fromDeposit: 0, depositReleased: 150, beyondDeposit: 0, extrasTotal: 0 });
    expect(d.holdAction).toBe("released");
    expect(d.summary).toMatch(/released in full \(not a refund\)/);
    expect(d.summary).not.toMatch(/\brefunded\b/i);
  });
  it("names a partial capture and remainder release to the cent", () => {
    const d = describeDepositSettlement({
      deposit: 200,
      fromDeposit: 85,
      depositReleased: 115,
      beyondDeposit: 0,
      extrasTotal: 85,
    });
    expect(d.holdAction).toBe("partially_captured");
    expect(d.summary).toContain("$85.00");
    expect(d.summary).toContain("$115.00");
    expect(d.summary).toMatch(/released \(not a refund\)/);
  });
  it("names a beyond-deposit card charge separately from the hold", () => {
    const d = describeDepositSettlement({
      deposit: 150,
      fromDeposit: 150,
      depositReleased: 0,
      beyondDeposit: 16,
      extrasTotal: 166,
    });
    expect(d.chargedBeyond).toBe("$16.00");
    expect(d.summary).toMatch(/further \$16\.00 charged/);
  });
  it("renter settlement line uses release language", () => {
    const line = renterSettlementLine(
      { extrasTotal: 85, fromDeposit: 85, depositReleased: 115, beyondDeposit: 0 },
      200,
    );
    expect(line).toMatch(/Extras \$85\.00/);
    expect(line).toMatch(/not a refund/);
  });
});

describe("payment recovery", () => {
  it("points a declined rental charge at card update and no hand-over", () => {
    const m = paymentRecoveryMessage("failed", "Rental charge declined: the card answered requires_payment_method");
    expect(m).toMatch(/Update your card/);
    expect(m).toMatch(/not handed over/);
  });
  it("explains a deposit-hold decline may already have charged the rental", () => {
    const m = paymentRecoveryMessage("charged", "Deposit hold declined: insufficient funds");
    expect(m).toMatch(/cancel for a refund of that charge/);
  });
  it("keeps settlement failures on the returned car path and names Confirm card", () => {
    const m = paymentRecoveryMessage("failed", "Settlement failed: the renter has no card on file");
    expect(m).toMatch(/already back/);
    expect(m).toMatch(/Confirm card/);
  });
  it("needsFreshPaymentConsent covers settlement and return-charge recovery", async () => {
    const { needsFreshPaymentConsent } = await import("./rentalPaymentConsent");
    expect(needsFreshPaymentConsent("Settlement failed: Your saved card changed since you consented.")).toBe(true);
    expect(needsFreshPaymentConsent("Return charge failed: Your saved card changed since you consented.")).toBe(true);
    expect(needsFreshPaymentConsent("Confirm the weekly rent again for the card that will be charged")).toBe(true);
  });
});

describe("captions", () => {
  it("masks the saved card for the rental panel", () => {
    expect(savedCardCaption({
      id: "pm_x", brand: "mastercard", last4: "4444", expMonth: 8, expYear: 2029, isDefault: true,
    })).toBe("Mastercard · •••• •••• •••• 4444 · exp 08/29");
  });
  it("states collection confirm amounts to the cent", () => {
    expect(collectionConfirmText({ rentalTotal: "135.00", deposit: "150.00", youngRenterFee: "0.00" }))
      .toContain("Charge rental $135.00");
  });
});

describe("server-stamped consent never trusts client card/time", () => {
  it("storeRequestConsent overwrites client last4/brand/time with server stamp", async () => {
    const { storeRequestConsent, buildRequestConsent, deskCollectionRecordCaption, renterConsentCaption, storeCollectionConsent } = await import("./rentalPaymentConsent");
    const clientish = buildRequestConsent(
      { rentalTotal: 135, deposit: 150, youngRenterFee: 0 },
      { last4: "9999", brand: "amex" },
      new Date("2020-01-01T00:00:00Z"),
    );
    const stored = storeRequestConsent(clientish, new Date("2026-12-15T05:00:00Z"), {
      last4: "4242", brand: "visa", paymentMethodId: "pm_e2e_rent75",
    });
    expect(stored.cardLast4).toBe("4242");
    expect(stored.cardBrand).toBe("visa");
    expect(stored.paymentMethodId).toBe("pm_e2e_rent75");
    expect(stored.acceptedAt).toBe("2026-12-15T05:00:00.000Z");
    expect(renterConsentCaption(stored)).toMatch(/Renter payment consent/);
    const desk = storeCollectionConsent(
      { rentalTotal: 135, deposit: 150, youngRenterFee: 0 },
      "admin-1",
      new Date("2026-12-15T06:00:00Z"),
      { last4: "4242", brand: "visa", paymentMethodId: "pm_e2e_rent75" },
    );
    expect(desk.kind).toBe("collection");
    expect(deskCollectionRecordCaption(desk)).toMatch(/Desk collection record \(not renter consent\)/);
    expect(deskCollectionRecordCaption(desk)).not.toMatch(/Renter payment consent/);
  });
});

describe("settlement recovery consent (cure 4)", () => {
  const owed = { extrasTotal: 200, fromDeposit: 150, depositReleased: 0, beyondDeposit: 50 };
  it("names $200.00 extras / $150.00 from deposit / $50.00 still owed", () => {
    expect(settlementStillOwed({ extrasTotal: 200, fromDeposit: 150, depositReleased: 0, beyondDeposit: 50 }, 150))
      .toEqual(owed);
    const text = settlementRecoveryConsentText(owed);
    expect(text).toMatch(/\$50\.00/);
    expect(text).toMatch(/\$200\.00/);
    expect(text).toMatch(/not a refund/);
    expect(confirmCardButtonLabel({ last4: "4242", brand: "visa" }, 50))
      .toBe("Confirm Visa •••• 4242 for $50.00");
  });
  it("validates and stores exact settlement figures", () => {
    const built = buildSettlementRecoveryConsent(owed, { last4: "4242", brand: "visa" });
    expect(validateSettlementRecoveryConsent(built, owed)).toBeNull();
    expect(validateSettlementRecoveryConsent({ ...built, beyondDeposit: 49 }, owed))
      .toMatch(/\$50\.00/);
    const stored = storeSettlementRecoveryConsent(built, new Date("2026-12-15T07:00:00Z"), {
      last4: "4242", brand: "visa", paymentMethodId: "pm_e2e_rent75",
    });
    expect(stored.kind).toBe("return_settlement");
    expect(stored.beyondDeposit).toBe(50);
    expect(stored.paymentMethodId).toBe("pm_e2e_rent75");
    expect(renterConsentCaption(stored)).toMatch(/still owed on card \$50\.00/);
  });
});

describe("driver return consent (cure 4)", () => {
  it("names $75.00 owed as $50.00 earnings + $25.00 card", () => {
    const still = driverReturnStillOwed(
      { damageAmount: 75, lateCharge: 0, returnFromEarnings: null },
      50,
    );
    expect(still).toMatchObject({ owedTotal: 75, fromEarnings: 50, fromCard: 25, fullySettled: false });
    const text = driverReturnConsentText(still);
    expect(text).toMatch(/\$50\.00/);
    expect(text).toMatch(/\$25\.00/);
    expect(text).toMatch(/\$75\.00/);
  });
  it("marks fullySettled when earnings already covered the owed amount (myFleetCar neighbour)", () => {
    const still = driverReturnStillOwed(
      { damageAmount: 75, lateCharge: 0, returnFromEarnings: 75, damageIntentId: null },
      0,
    );
    expect(still.fullySettled).toBe(true);
    expect(still.fromCard).toBe(0);
  });
  it("validates and stores exact return split", () => {
    const owed = { damageAmount: 75, lateCharge: 0, owedTotal: 75, fromEarnings: 50, fromCard: 25 };
    const built = buildDriverReturnConsent(owed, { last4: "5555", brand: "mastercard" });
    expect(validateDriverReturnConsent(built, owed)).toBeNull();
    expect(validateDriverReturnConsent({ ...built, fromCard: 30 }, owed)).toMatch(/\$25\.00/);
    const stored = storeDriverReturnConsent(built, new Date("2026-12-15T08:00:00Z"), {
      last4: "5555", brand: "mastercard", paymentMethodId: "pm_e2e_rent75_b",
    });
    expect(stored.kind).toBe("driver_return");
    expect(renterConsentCaption(stored)).toMatch(/\$50\.00 earnings \+ \$25\.00 card/);
  });
});
