/**
 * Saved Stripe card panel for rental request doors (WO #11375).
 * Shows the masked card from /api/payment/methods, pre-submit gates
 * (payments unconfigured / no card / expired / setup unavailable), and a
 * link to add or change a card that returns to the rental with dates intact.
 */
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CreditCard, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStripeConfig } from "@/hooks/useStripeConfig";
import {
  defaultSavedCard,
  rentalPaymentGate,
  savedCardCaption,
  type RentalPaymentGate,
} from "@shared/rentalPaymentConsent";
import type { SavedCardSummary } from "@shared/paymentMethodDisplay";

interface PaymentMethodsResponse {
  hasPaymentMethod: boolean;
  methods: SavedCardSummary[];
  defaultPaymentMethodId: string | null;
}

export function useRentalSavedCard() {
  const { data: stripeConfig, isLoading: configLoading } = useStripeConfig();
  const { data: paymentMethods, isLoading: methodsLoading, isError, error } = useQuery<PaymentMethodsResponse>({
    queryKey: ["/api/payment/methods"],
    retry: false,
  });
  const methods = paymentMethods?.methods ?? [];
  const card = defaultSavedCard(methods, paymentMethods?.defaultPaymentMethodId ?? null);
  const hasCardOnFile = !!(paymentMethods?.hasPaymentMethod || card);
  const { gate, message } = rentalPaymentGate({
    stripeEnabled: !!stripeConfig?.enabled,
    cardOnFileEnabled: !!stripeConfig?.cardOnFileEnabled,
    hasCardOnFile,
    card,
  });
  return {
    card,
    gate: (isError ? "card_setup_unavailable" : gate) as RentalPaymentGate,
    message: isError
      ? ((error as Error)?.message || "Payments are temporarily unavailable. Try again in a few minutes.")
      : message,
    isLoading: configLoading || methodsLoading,
    stripeEnabled: !!stripeConfig?.enabled,
    cardOnFileEnabled: !!stripeConfig?.cardOnFileEnabled,
  };
}

export function cardSetupReturnHref(returnTo: string): string {
  const safe = returnTo.startsWith("/") ? returnTo : "/rent";
  return `/card-setup?return=${encodeURIComponent(safe)}`;
}

export function RentalSavedCardPanel({
  returnTo,
  role = "renter",
}: {
  /** Path (+ query) to come back to after add/change card. */
  returnTo: string;
  role?: "renter" | "driver";
}) {
  const { card, gate, message, isLoading } = useRentalSavedCard();
  const setupHref = cardSetupReturnHref(returnTo);
  const changeLabel = card ? "Change card" : "Add a card";

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="rental-card-loading">
        <Loader2 className="w-3 h-3 animate-spin" /> Checking your saved card…
      </div>
    );
  }

  return (
    <div className="rounded-md border p-3 space-y-2" data-testid="rental-saved-card-panel" data-gate={gate}>
      <div className="flex items-start gap-2">
        <CreditCard className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" />
        <div className="min-w-0 flex-1 space-y-1">
          {gate === "ready" && card && (
            <>
              <p className="text-sm font-medium" data-testid="text-rental-saved-card">{savedCardCaption(card)}</p>
              <p className="text-xs text-muted-foreground" data-testid="text-rental-card-reuse">
                {role === "driver"
                  ? "Weekly rent uses this saved card at collection (unless you pay from earnings first)."
                  : "This saved card is used at collection for the rental charge and the deposit hold."}
              </p>
            </>
          )}
          {gate === "ready" && !card && (
            <p className="text-sm" data-testid="text-rental-card-on-file">A card is on file and will be used at collection.</p>
          )}
          {gate !== "ready" && (
            <p className="text-sm text-destructive flex items-start gap-1" data-testid="text-rental-card-gate">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{message}</span>
            </p>
          )}
        </div>
      </div>
      {gate !== "payments_unconfigured" && (
        <Link href={setupHref}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            data-testid="button-rental-change-card"
            disabled={gate === "card_setup_unavailable" && !card}
          >
            {gate === "card_setup_unavailable" && !card ? "Card setup unavailable" : changeLabel}
          </Button>
        </Link>
      )}
    </div>
  );
}
