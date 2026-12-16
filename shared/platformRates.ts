/**
 * Figures on the platform rate card — the same row storage.getPlatformRates()
 * reads and every booking door prices with (server/bookingQuote.ts).
 */
export interface PlatformRates {
  minimumFare: number;
  baseFare: number;
  perMinuteRate: number;
  perMileRate: number;
  surgeAdjustment: number;
  xlMultiplier: number;
  suvMultiplier: number;
}

/** Fallback when the database row is missing or unreadable (storage + public pages). */
export const DEFAULT_PLATFORM_RATES: PlatformRates = {
  minimumFare: 7.65,
  baseFare: 4.0,
  perMinuteRate: 0.29,
  perMileRate: 0.9,
  surgeAdjustment: 0,
  xlMultiplier: 1.5,
  suvMultiplier: 1.8,
};

export function mergePlatformRates(partial: Partial<PlatformRates> = {}): PlatformRates {
  return { ...DEFAULT_PLATFORM_RATES, ...partial };
}

/** Dollar amounts shown to riders (always two decimals). */
export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return "—";
  return `$${amount.toFixed(2)}`;
}

/** Per-mile and per-minute figures on the rate card — full stored precision (up to 4 decimals). */
export function formatUsdRateComponent(amount: number): string {
  if (!Number.isFinite(amount)) return "—";
  const fixed = amount.toFixed(4);
  const trimmed = fixed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
  return `$${trimmed}`;
}