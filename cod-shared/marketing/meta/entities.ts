/**
 * Meta's campaigns, ad sets and ads, as the store keeps them: one shape for
 * the three levels (Meta, TikTok and Google all nest campaign → group → ad).
 *
 * Meta's lists leave out archived and deleted objects unless asked for them
 * by status, and an archived campaign still has the spend of its days, so
 * every list asks for every status (`ALL_STATUSES_FILTER`).
 */

import { toCount } from "./insights";

export const OBJECT_LEVELS = ["campaign", "adset", "ad"] as const;
export type ObjectLevel = (typeof OBJECT_LEVELS)[number];

/** Every `effective_status` Meta documents for campaigns, ad sets and ads; a list asked with all of them misses nothing. */
export const EFFECTIVE_STATUSES = [
  "ACTIVE",
  "PAUSED",
  "DELETED",
  "PENDING_REVIEW",
  "DISAPPROVED",
  "PREAPPROVED",
  "PENDING_BILLING_INFO",
  "CAMPAIGN_PAUSED",
  "ARCHIVED",
  "ADSET_PAUSED",
  "IN_PROCESS",
  "WITH_ISSUES",
] as const;

export const ALL_STATUSES_FILTER = [{ field: "effective_status", operator: "IN", value: EFFECTIVE_STATUSES }];

/** The size Meta is asked to make an ad's picture. */
export const THUMBNAIL_SIZE = 320;

export const CAMPAIGN_FIELDS = ["id", "account_id", "name", "objective", "effective_status", "configured_status", "created_time", "updated_time", "daily_budget", "lifetime_budget"] as const;
export const ADSET_FIELDS = ["id", "account_id", "campaign_id", "name", "effective_status", "configured_status", "created_time", "updated_time", "optimization_goal", "promoted_object", "attribution_spec", "daily_budget", "lifetime_budget", "destination_type"] as const;
export const AD_FIELDS = [
  "id",
  "account_id",
  "campaign_id",
  "adset_id",
  "name",
  "effective_status",
  "configured_status",
  "created_time",
  "updated_time",
  `creative.thumbnail_width(${THUMBNAIL_SIZE}).thumbnail_height(${THUMBNAIL_SIZE}){id,object_type,url_tags,thumbnail_url,video_id,object_story_spec{link_data{link},video_data{call_to_action{value{link}}}}}`,
] as const;

export interface MarketingObject {
  level: ObjectLevel;
  id: string;
  accountId: string;
  campaignId: string | null;
  adsetId: string | null;
  /** The name as Meta has it. */
  name: string;
  effectiveStatus: string | null;
  configuredStatus: string | null;
  objective: string | null;
  optimizationGoal: string | null;
  promotedPixelId: string | null;
  promotedEvent: string | null;
  /** The ad set's attribution spec, as Meta gives it (JSON). */
  attributionSpec: string | null;
  /** Budgets in the account currency's minor unit, as Meta gives them. */
  dailyBudgetMinor: number | null;
  lifetimeBudgetMinor: number | null;
  createdTime: string | null;
  updatedTime: string | null;
  creativeId: string | null;
  creativeType: string | null;
  urlTags: string | null;
  /** The creative's link, when Meta gives it (a creative built from a post has none). */
  link: string | null;
  thumbnailUrl: string | null;
  /** When Meta's signed picture URL stops working (ISO), when it says. */
  thumbnailExpiresAt: string | null;
  videoId: string | null;
}

const ID = /^\d{1,32}$/;
const MAX_NAME = 400;
const MAX_URL = 2_000;

const idOrNull = (value: unknown): string | null => (typeof value === "string" && ID.test(value) ? value : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : null);
const textOrNull = (value: unknown, max = MAX_NAME): string | null => (typeof value === "string" && value.length > 0 ? value.slice(0, max) : null);

/** Meta's time ("2026-08-18T14:47:14+0100") as ISO UTC, or null. */
export function metaTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const fixed = value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const ms = Date.parse(fixed);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * When a signed Meta picture URL expires: its `oe` parameter, hexadecimal
 * Unix seconds. Null when the URL carries none or is not Meta's.
 */
export function thumbnailExpiry(url: string | null): string | null {
  if (!url) return null;
  try {
    const oe = new URL(url).searchParams.get("oe");
    if (!oe || !/^[0-9a-f]{1,12}$/i.test(oe)) return null;
    return new Date(parseInt(oe, 16) * 1000).toISOString();
  } catch {
    return null;
  }
}

/** A name for showing: Meta's names often carry invisible direction marks around Arabic text. */
export function displayName(name: string): string {
  return name.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_URL) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

function json(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

/** One campaign, ad set or ad from Meta's lists, or null when it lacks what identifies it. */
export function objectOf(level: ObjectLevel, row: Record<string, unknown>): MarketingObject | null {
  const id = idOrNull(row.id);
  const accountId = idOrNull(row.account_id);
  if (!id || !accountId) return null;
  const campaignId = level === "campaign" ? id : idOrNull(row.campaign_id);
  const adsetId = level === "ad" ? idOrNull(row.adset_id) : level === "adset" ? id : null;
  if (level !== "campaign" && !campaignId) return null;
  if (level === "ad" && !adsetId) return null;
  const promoted = (row.promoted_object && typeof row.promoted_object === "object" ? row.promoted_object : {}) as Record<string, unknown>;
  const creative = (row.creative && typeof row.creative === "object" ? row.creative : null) as Record<string, unknown> | null;
  const story = (creative?.object_story_spec && typeof creative.object_story_spec === "object" ? creative.object_story_spec : {}) as Record<string, any>;
  const thumbnailUrl = httpsUrl(creative?.thumbnail_url);
  return {
    level,
    id,
    accountId,
    campaignId,
    adsetId,
    name: textOrNull(row.name) ?? "",
    effectiveStatus: textOrNull(row.effective_status, 40),
    configuredStatus: textOrNull(row.configured_status, 40),
    objective: textOrNull(row.objective, 60),
    optimizationGoal: textOrNull(row.optimization_goal, 60),
    promotedPixelId: idOrNull(promoted.pixel_id),
    promotedEvent: textOrNull(promoted.custom_event_type, 60),
    attributionSpec: json(row.attribution_spec),
    dailyBudgetMinor: toCount(row.daily_budget),
    lifetimeBudgetMinor: toCount(row.lifetime_budget),
    createdTime: metaTime(row.created_time),
    updatedTime: metaTime(row.updated_time),
    creativeId: idOrNull(creative?.id),
    creativeType: textOrNull(creative?.object_type, 40),
    urlTags: textOrNull(creative?.url_tags, MAX_URL),
    link: httpsUrl(story.link_data?.link) ?? httpsUrl(story.video_data?.call_to_action?.value?.link),
    thumbnailUrl,
    thumbnailExpiresAt: thumbnailExpiry(thumbnailUrl),
    videoId: idOrNull(creative?.video_id),
  };
}
