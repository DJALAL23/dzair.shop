/**
 * The words of ads reporting (marketing analytics, Meta first).
 *
 * A **connection** is one token the merchant pasted: it opens every ad
 * account its Meta user or system user can see. An **ad account** is
 * followed or not; only followed accounts are synced. Its **days** are its
 * own (the ad account's time zone), as Meta reports them, and its money is
 * in its own currency. **Meta says** is Meta's own count of results (its
 * default attribution window, the number Ads Manager shows); **Wocart
 * measured** is the store's own orders tied to an ad by the click. The two
 * are shown side by side and never added together.
 */

import type { GraphErrorKind } from "./meta/graph";

export const MARKETING_PLATFORMS = ["meta"] as const;
export type MarketingPlatform = (typeof MARKETING_PLATFORMS)[number];

/** `ok` while the token answers; `broken` once Meta refuses it (expired, revoked, permission removed). */
export const CONNECTION_STATUSES = ["ok", "broken"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export type MarketingErrorKind = GraphErrorKind;

/** Meta, TikTok and Google all nest campaign → group → ad. */
export const OBJECT_LEVELS = ["campaign", "adset", "ad"] as const;
export type ObjectLevel = (typeof OBJECT_LEVELS)[number];

/** What started a sync of an account. */
export const SYNC_CAUSES = ["schedule", "manual", "follow"] as const;
export type SyncCause = (typeof SYNC_CAUSES)[number];

/** `done`: every step it set out to do; `partial`: stopped to stay within limits and resumes next run; `failed`: Meta refused. */
export const SYNC_OUTCOMES = ["done", "partial", "failed"] as const;
export type SyncOutcome = (typeof SYNC_OUTCOMES)[number];

/** Meta's `account_status` codes, as Meta documents them. */
export const META_ACCOUNT_STATUSES: Readonly<Record<number, string>> = {
  1: "active",
  2: "disabled",
  3: "unsettled",
  7: "pending_risk_review",
  8: "pending_settlement",
  9: "in_grace_period",
  100: "pending_closure",
  101: "closed",
  201: "any_active",
  202: "any_closed",
};

/** Days back the first sync of a followed account reads, unless the merchant asks for more. */
export const DEFAULT_BACKFILL_DAYS = 90;
/** Meta refuses a time range starting more than 37 months ago (error 3018). */
export const META_HISTORY_MONTHS = 37;
/** Meta keeps correcting a day's numbers for 28 days; after that they stay. */
export const META_SETTLE_DAYS = 28;
