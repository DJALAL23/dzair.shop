/**
 * Meta's daily numbers per ad, read from the Insights API, in the shape the
 * store keeps them.
 *
 * Money arrives as decimal strings ("15381.93", up to six decimals on
 * breakdown rows) in the ad account's currency and is kept as whole
 * micro-units, so sums are exact. Counts arrive as strings too.
 *
 * Meta's results (purchases, leads…) are taken by exact action name, never
 * through the `omni_*` totals, which add in-app and on-Facebook actions to
 * the website's. Each result is kept as Meta reports it by default — the ad
 * set's own attribution setting, the number Ads Manager shows — and per
 * attribution window. Windows overlap (a purchase within a day of a click is
 * also within seven days of it), so they are never added together.
 */

/** Decimal string to integer micro-units, exactly; null when it is not a plain non-negative decimal. */
export function toMicros(value: unknown): number | null {
  if (typeof value === "number") value = Number.isFinite(value) ? String(value) : "";
  if (typeof value !== "string") return null;
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return null;
  const whole = Number(match[1]);
  const digits = match[2] ?? "";
  let fraction = Number((digits + "000000").slice(0, 6));
  // A seventh decimal rounds half up; Meta sends at most six.
  if (digits.length > 6 && Number(digits[6]) >= 5) fraction += 1;
  return whole * 1_000_000 + fraction;
}

/** A count string ("441447") to an integer; null when it is not one. */
export function toCount(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string" || !/^\d{1,15}$/.test(value.trim())) return null;
  return Number(value.trim());
}

/** The attribution windows kept beside Meta's default number (`value`). `7d_view` and `28d_view` no longer answer. */
export const ATTRIBUTION_WINDOWS = ["1d_click", "7d_click", "28d_click", "1d_view"] as const;
export type AttributionWindow = (typeof ATTRIBUTION_WINDOWS)[number];

/** Meta's results Wocart keeps, each by its one exact action name. */
export const META_RESULTS = {
  purchases: "offsite_conversion.fb_pixel_purchase",
  leads: "offsite_conversion.fb_pixel_lead",
  checkouts: "offsite_conversion.fb_pixel_initiate_checkout",
  addsToCart: "offsite_conversion.fb_pixel_add_to_cart",
  contentViews: "offsite_conversion.fb_pixel_view_content",
  messagingStarted: "onsite_conversion.messaging_conversation_started_7d",
} as const;
export type MetaResult = keyof typeof META_RESULTS;
export const META_RESULT_KEYS = Object.keys(META_RESULTS) as MetaResult[];

/** The results whose money value Meta also reports, from what the pixel sent. */
export const META_VALUED_RESULTS = ["purchases"] as const satisfies readonly MetaResult[];

/** Meta's documented action names for two counts the Insights fields do not give directly. */
const LANDING_PAGE_VIEW = "landing_page_view";
/** "3-Second Video Views" (Meta, Ads Action Stats). */
const THREE_SECOND_VIEW = "video_view";

/** The Insights fields a day row asks for. A field Meta does not know refuses the whole call (#100), so this list is pinned by a test. */
export const AD_DAY_FIELDS = [
  "account_id",
  "account_currency",
  "campaign_id",
  "adset_id",
  "ad_id",
  "date_start",
  "date_stop",
  "attribution_setting",
  "spend",
  "impressions",
  "reach",
  "clicks",
  "inline_link_clicks",
  "outbound_clicks",
  "actions",
  "action_values",
  "video_play_actions",
  "video_thruplay_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p95_watched_actions",
  "video_p100_watched_actions",
] as const;

/** One result in Meta's default window and in each kept window. */
export interface ResultCounts {
  value: number;
  windows: Partial<Record<AttributionWindow, number>>;
}

export interface AdDay {
  accountId: string;
  campaignId: string;
  adsetId: string;
  adId: string;
  /** The ad account's day (its own time zone), YYYY-MM-DD. */
  day: string;
  currency: string;
  /** Meta's name for the ad set's attribution setting on this row, e.g. `1d_view_7d_click_1d_ev`. */
  attributionSetting: string | null;
  spendMicros: number;
  impressions: number;
  /** People reached by this ad on this day; never summed across days or ads. */
  reach: number;
  clicks: number;
  linkClicks: number;
  outboundClicks: number;
  landingPageViews: number;
  videoPlays: number;
  videoThreeSecondViews: number;
  videoThruPlays: number;
  videoP25: number;
  videoP50: number;
  videoP75: number;
  videoP95: number;
  videoP100: number;
  results: Record<MetaResult, ResultCounts>;
  /** Value of purchases as Meta reports it, in the account's currency (micro-units), default window and per window. */
  purchaseValue: { valueMicros: number; windowsMicros: Partial<Record<AttributionWindow, number>> };
}

interface ActionStat {
  action_type?: unknown;
  value?: unknown;
  [window: string]: unknown;
}

function stats(value: unknown): ActionStat[] {
  return Array.isArray(value) ? (value.filter((entry) => entry && typeof entry === "object") as ActionStat[]) : [];
}

function find(list: ActionStat[], actionType: string): ActionStat | undefined {
  return list.find((entry) => entry.action_type === actionType);
}

const countOf = (entry: ActionStat | undefined, key = "value"): number => (entry ? toCount(entry[key]) ?? 0 : 0);
const microsOf = (entry: ActionStat | undefined, key = "value"): number => (entry ? toMicros(entry[key]) ?? 0 : 0);

function windowsOf(entry: ActionStat | undefined, read: (entry: ActionStat, key: string) => number): Partial<Record<AttributionWindow, number>> {
  const windows: Partial<Record<AttributionWindow, number>> = {};
  if (!entry) return windows;
  for (const window of ATTRIBUTION_WINDOWS) if (entry[window] !== undefined) windows[window] = read(entry, window);
  return windows;
}

/** The first entry's count, for Meta's single-entry video fields (`[{action_type: "video_view", value}]`). */
const firstCount = (value: unknown): number => countOf(stats(value)[0]);

const ID = /^\d{1,32}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One Insights row (`level=ad`, `time_increment=1`) as a day of one ad, or
 * null when it lacks what identifies it. A day may have results and no spend:
 * Meta counts a purchase on the day it happened.
 */
export function adDayOf(row: Record<string, unknown>): AdDay | null {
  const accountId = String(row.account_id ?? "");
  const campaignId = String(row.campaign_id ?? "");
  const adsetId = String(row.adset_id ?? "");
  const adId = String(row.ad_id ?? "");
  const day = String(row.date_start ?? "");
  if (![accountId, campaignId, adsetId, adId].every((id) => ID.test(id)) || !DAY.test(day)) return null;
  if (row.date_stop !== undefined && row.date_stop !== row.date_start) return null;
  const actions = stats(row.actions);
  const values = stats(row.action_values);
  const results = {} as Record<MetaResult, ResultCounts>;
  for (const key of META_RESULT_KEYS) {
    const entry = find(actions, META_RESULTS[key]);
    results[key] = { value: countOf(entry), windows: windowsOf(entry, (e, k) => countOf(e, k)) };
  }
  const purchaseValue = find(values, META_RESULTS.purchases);
  return {
    accountId,
    campaignId,
    adsetId,
    adId,
    day,
    currency: typeof row.account_currency === "string" ? row.account_currency : "",
    attributionSetting: typeof row.attribution_setting === "string" ? row.attribution_setting : null,
    spendMicros: toMicros(row.spend) ?? 0,
    impressions: toCount(row.impressions) ?? 0,
    reach: toCount(row.reach) ?? 0,
    clicks: toCount(row.clicks) ?? 0,
    linkClicks: toCount(row.inline_link_clicks) ?? 0,
    outboundClicks: countOf(find(stats(row.outbound_clicks), "outbound_click")),
    landingPageViews: countOf(find(actions, LANDING_PAGE_VIEW)),
    videoPlays: firstCount(row.video_play_actions),
    videoThreeSecondViews: countOf(find(actions, THREE_SECOND_VIEW)),
    videoThruPlays: firstCount(row.video_thruplay_watched_actions),
    videoP25: firstCount(row.video_p25_watched_actions),
    videoP50: firstCount(row.video_p50_watched_actions),
    videoP75: firstCount(row.video_p75_watched_actions),
    videoP95: firstCount(row.video_p95_watched_actions),
    videoP100: firstCount(row.video_p100_watched_actions),
    results,
    purchaseValue: { valueMicros: microsOf(purchaseValue), windowsMicros: windowsOf(purchaseValue, (e, k) => microsOf(e, k)) },
  };
}

/** The Insights fields a region row asks for (campaign level, one day). */
export const REGION_DAY_FIELDS = ["account_id", "campaign_id", "date_start", "date_stop", "spend", "impressions", "inline_link_clicks"] as const;

export interface RegionDay {
  accountId: string;
  campaignId: string;
  day: string;
  /** Meta's region name, as written ("Algiers Province", "Unknown"). */
  region: string;
  spendMicros: number;
  impressions: number;
  linkClicks: number;
}

/** One region row (`breakdowns=region`), or null when it lacks what identifies it. Meta gives no website results by region. */
export function regionDayOf(row: Record<string, unknown>): RegionDay | null {
  const accountId = String(row.account_id ?? "");
  const campaignId = String(row.campaign_id ?? "");
  const day = String(row.date_start ?? "");
  const region = typeof row.region === "string" ? row.region.trim() : "";
  if (!ID.test(accountId) || !ID.test(campaignId) || !DAY.test(day) || !region || region.length > 120) return null;
  if (row.date_stop !== undefined && row.date_stop !== row.date_start) return null;
  return {
    accountId,
    campaignId,
    day,
    region,
    spendMicros: toMicros(row.spend) ?? 0,
    impressions: toCount(row.impressions) ?? 0,
    linkClicks: toCount(row.inline_link_clicks) ?? 0,
  };
}

/** The Insights fields a placement row asks for (ad set level, one day, `breakdowns=publisher_platform,platform_position`). */
export const PLACEMENT_DAY_FIELDS = ["account_id", "account_currency", "campaign_id", "adset_id", "date_start", "date_stop", "spend", "impressions", "inline_link_clicks", "actions"] as const;
export const PLACEMENT_BREAKDOWNS = "publisher_platform,platform_position";

export interface PlacementDay {
  accountId: string;
  campaignId: string;
  adsetId: string;
  day: string;
  currency: string;
  /** Meta's names, as written: `facebook`, `instagram`… */
  publisherPlatform: string;
  /** Meta's names, as written: `feed`, `facebook_reels`, `instagram_stories`… */
  platformPosition: string;
  spendMicros: number;
  impressions: number;
  linkClicks: number;
  /** Meta's purchases in its default window. */
  purchases: number;
}

const NAME = /^[a-z0-9_]{1,60}$/;

/** One placement row, or null when it lacks what identifies it. */
export function placementDayOf(row: Record<string, unknown>): PlacementDay | null {
  const accountId = String(row.account_id ?? "");
  const campaignId = String(row.campaign_id ?? "");
  const adsetId = String(row.adset_id ?? "");
  const day = String(row.date_start ?? "");
  const publisherPlatform = typeof row.publisher_platform === "string" ? row.publisher_platform.trim() : "";
  const platformPosition = typeof row.platform_position === "string" ? row.platform_position.trim() : "";
  if (![accountId, campaignId, adsetId].every((id) => ID.test(id)) || !DAY.test(day) || !NAME.test(publisherPlatform) || !NAME.test(platformPosition)) return null;
  if (row.date_stop !== undefined && row.date_stop !== row.date_start) return null;
  return {
    accountId,
    campaignId,
    adsetId,
    day,
    currency: typeof row.account_currency === "string" ? row.account_currency : "",
    publisherPlatform,
    platformPosition,
    spendMicros: toMicros(row.spend) ?? 0,
    impressions: toCount(row.impressions) ?? 0,
    linkClicks: toCount(row.inline_link_clicks) ?? 0,
    purchases: countOf(find(stats(row.actions), META_RESULTS.purchases)),
  };
}

/** The Insights fields an asset row asks for (ad level, one day, one asset breakdown). */
export const ASSET_DAY_FIELDS = ["account_id", "account_currency", "campaign_id", "adset_id", "ad_id", "date_start", "date_stop", "spend", "impressions", "inline_link_clicks", "actions"] as const;

/** Meta's asset breakdowns Wocart reads: videos and images together, headlines, primary texts. */
export const ASSET_BREAKDOWNS = { media: "media_asset", titles: "title_asset", bodies: "body_asset" } as const;
export type AssetBreakdown = keyof typeof ASSET_BREAKDOWNS;

export type AssetKind = "video" | "image" | "title" | "body";

export interface AssetInfo {
  /** `video:<video id>`, `image:<hash>`, `title:<id>` or `body:<id>`: one video is one key in every ad that shows it. */
  key: string;
  kind: AssetKind;
  name: string | null;
  text: string | null;
  thumbnailUrl: string | null;
}

export interface AssetDay {
  accountId: string;
  campaignId: string;
  adsetId: string;
  adId: string;
  day: string;
  currency: string;
  asset: AssetInfo;
  spendMicros: number;
  impressions: number;
  linkClicks: number;
  purchases: number;
  /** 3-second video views. Meta gives no ThruPlays on an asset row: a video's hold rate cannot be known. */
  video3sViews: number;
}

const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const httpsUrl = (value: unknown): string | null => (typeof value === "string" && /^https:\/\//.test(value) && value.length <= 2048 ? value : null);

/** The asset a row is split by, or null when Meta named none Wocart knows. */
export function assetOf(breakdown: AssetBreakdown, value: unknown): AssetInfo | null {
  if (!value || typeof value !== "object") return null;
  const asset = value as Record<string, unknown>;
  if (breakdown === "media") {
    if (asset.asset_type === "video_asset" && ASSET_ID.test(String(asset.video_id ?? ""))) {
      return { key: `video:${asset.video_id}`, kind: "video", name: text(asset.video_name, 300), text: null, thumbnailUrl: httpsUrl(asset.thumbnail_url) };
    }
    if (asset.asset_type === "image_asset" && ASSET_ID.test(String(asset.hash ?? ""))) {
      return { key: `image:${asset.hash}`, kind: "image", name: text(asset.name, 300), text: null, thumbnailUrl: httpsUrl(asset.url) };
    }
    return null;
  }
  const words = text(asset.text, 5000);
  if (!words || !ASSET_ID.test(String(asset.id ?? ""))) return null;
  const kind = breakdown === "titles" ? "title" : "body";
  return { key: `${kind}:${asset.id}`, kind, name: null, text: words, thumbnailUrl: null };
}

/** One asset row of an ad's day, or null when it lacks what identifies it. */
export function assetDayOf(breakdown: AssetBreakdown, row: Record<string, unknown>): AssetDay | null {
  const accountId = String(row.account_id ?? "");
  const campaignId = String(row.campaign_id ?? "");
  const adsetId = String(row.adset_id ?? "");
  const adId = String(row.ad_id ?? "");
  const day = String(row.date_start ?? "");
  if (![accountId, campaignId, adsetId, adId].every((id) => ID.test(id)) || !DAY.test(day)) return null;
  if (row.date_stop !== undefined && row.date_stop !== row.date_start) return null;
  const asset = assetOf(breakdown, row[ASSET_BREAKDOWNS[breakdown]]);
  if (!asset) return null;
  const actions = stats(row.actions);
  return {
    accountId,
    campaignId,
    adsetId,
    adId,
    day,
    currency: typeof row.account_currency === "string" ? row.account_currency : "",
    asset,
    spendMicros: toMicros(row.spend) ?? 0,
    impressions: toCount(row.impressions) ?? 0,
    linkClicks: toCount(row.inline_link_clicks) ?? 0,
    purchases: countOf(find(actions, META_RESULTS.purchases)),
    video3sViews: countOf(find(actions, THREE_SECOND_VIEW)),
  };
}
