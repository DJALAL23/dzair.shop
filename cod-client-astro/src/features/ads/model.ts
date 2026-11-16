/**
 * What the dashboard says about a Meta connection and an ad account: pure
 * rules, so every screen words the same state the same way.
 */

import { META_ACCOUNT_STATUSES } from "../../../../cod-shared/marketing/model";
import type { AdAccount, AdsConnection } from "./types";

/** Warn this long before a token stops working. */
export const EXPIRY_WARNING_DAYS = 14;

export type ExpiryState = "never" | "unknown" | "later" | "soon" | "expired";

/** How long the token has: a system user's never ends; a person's usually does, and Meta may not say. */
export function expiryState(connection: Pick<AdsConnection, "expiresAt" | "tokenType">, now: number = Date.now()): ExpiryState {
  if (!connection.expiresAt) return connection.tokenType ? "never" : "unknown";
  const left = Date.parse(connection.expiresAt) - now;
  if (left <= 0) return "expired";
  return left <= EXPIRY_WARNING_DAYS * 86_400_000 ? "soon" : "later";
}

export type SyncState = "not_followed" | "first_sync" | "reading_history" | "up_to_date" | "waiting" | "retrying" | "refused" | "no_token";

/** Where an ad account's sync stands, in one word. */
export function syncState(account: AdAccount, now: number = Date.now()): SyncState {
  if (!account.followed) return account.connectionId ? "not_followed" : "no_token";
  if (account.retryAfter && Date.parse(account.retryAfter) > now) return account.errorKind && account.errorKind !== "throttled" && account.errorKind !== "transient" ? "refused" : "waiting";
  if (account.errorKind === "throttled" || account.errorKind === "transient") return "retrying";
  if (account.errorKind) return "refused";
  if (!account.recentSyncedAt) return "first_sync";
  if (account.backfillFrom && (!account.backfilledFrom || account.backfilledFrom > account.backfillFrom)) return "reading_history";
  return "up_to_date";
}

/** Meta's account status code, as a key of the `ads` copy. */
export function accountStatusKey(code: number | null): string {
  return `account_status.${code !== null && META_ACCOUNT_STATUSES[code] ? META_ACCOUNT_STATUSES[code] : "unknown"}`;
}

/** The currencies a merchant can give Wocart a dinar rate for (Costs → Exchange rates). */
export const RATED_CURRENCIES = ["USD", "EUR"] as const;

export type RateNeed = "none" | "set_rate" | "not_supported";

/** Whether an account's spend can be counted in dinars: DZD as is, USD or EUR at the merchant's rate, others not. */
export function rateNeed(currency: string, ratedCurrencies: readonly string[] | null, hasRealCost = false): RateNeed {
  if (currency === "DZD" || hasRealCost) return "none";
  if (!(RATED_CURRENCIES as readonly string[]).includes(currency)) return "not_supported";
  if (ratedCurrencies === null) return "none";
  return ratedCurrencies.includes(currency) ? "none" : "set_rate";
}

const ERROR_KEYS: Record<string, string> = {
  ADS_TOKEN_REFUSED: "errors.token_refused",
  ADS_TOKEN_CANNOT_READ: "errors.cannot_read",
  ADS_PLATFORM_UNAVAILABLE: "errors.meta_unavailable",
  ADS_CONNECTION_NOT_FOUND: "errors.connection_gone",
  ADS_ACCOUNT_NOT_FOUND: "errors.account_gone",
  ADS_ACCOUNT_NOT_CONNECTED: "errors.not_connected",
  ADS_SYNC_TOO_SOON: "errors.too_soon",
  VALIDATION_FAILED: "errors.not_a_token",
};

const codeOf = (cause: unknown) => (cause && typeof cause === "object" && "code" in cause ? String((cause as { code: unknown }).code) : "");

/** Why Wocart or Meta refused, in the merchant's words. */
export function adsError(cause: unknown, t: (key: string) => string): string {
  return t(ERROR_KEYS[codeOf(cause)] ?? "errors.generic");
}

/** Why the last sync stopped, from Meta's refusal kind. */
export function refusalKey(kind: string | null): string {
  switch (kind) {
    case "token":
      return "refusal.token";
    case "permission":
    case "not_found":
      return "refusal.permission";
    case "throttled":
      return "refusal.throttled";
    case "transient":
      return "refusal.transient";
    default:
      return "refusal.other";
  }
}

/** What one top-up really cost, in dinars: the card's amount × what each unit of its currency cost, or the card's amount when it was charged in dinars. */
export function paidInDinars(cardAmount: number, cardCurrency: string, unitPrice: number | null): number | null {
  if (!(cardAmount > 0)) return null;
  if (cardCurrency === "DZD") return Math.round(cardAmount * 100) / 100;
  if (unitPrice === null || !(unitPrice > 0)) return null;
  return Math.round(cardAmount * unitPrice * 100) / 100;
}

/** What one unit of the ad account's currency really costs, in dinars. */
export function dinarsPerUnit(charged: number, paidDzd: number | null): number | null {
  return charged > 0 && paidDzd !== null && paidDzd > 0 ? paidDzd / charged : null;
}

/** The Real Cost in force on a day: the latest one from that day or before. */
export function realCostOn<T extends { accountId: string; validFrom: string }>(costs: readonly T[], accountId: string, day: string): T | null {
  let best: T | null = null;
  for (const cost of costs) if (cost.accountId === accountId && cost.validFrom <= day && (!best || cost.validFrom > best.validFrom)) best = cost;
  return best;
}

/** Whether a Real Cost looks like a typo: a Meta dinar between 0.8 and 5 DA, a dollar or euro between 50 and 1,000 DA. */
export function plausibleRealCost(accountCurrency: string, perUnit: number): boolean {
  return accountCurrency === "DZD" ? perUnit >= 0.8 && perUnit <= 5 : perUnit >= 50 && perUnit <= 1_000;
}
