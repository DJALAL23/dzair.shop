/** One Meta token pasted for ads reporting. The token itself never reaches the dashboard. */
export interface AdsConnection {
  id: string;
  platform: "meta";
  label: string;
  subjectId: string | null;
  subjectName: string | null;
  /** `SYSTEM_USER` never expires; `USER` usually does. Null when Meta would not say. */
  tokenType: string | null;
  scopes: string[];
  /** Null when it never expires (a system user) or Meta would not say (see tokenType). */
  expiresAt: string | null;
  dataAccessExpiresAt: string | null;
  status: "ok" | "broken";
  errorKind: string | null;
  errorMessage: string | null;
  checkedAt: string | null;
  createdAt: string;
}

export interface AdsSyncRun {
  startedAt: string;
  finishedAt: string | null;
  cause: "schedule" | "manual" | "follow";
  outcome: "done" | "partial" | "failed" | null;
  steps: string[];
  calls: number;
  rowsWritten: number;
  errorKind: string | null;
  errorMessage: string | null;
}

/** What an ad account's spend really costs, from one of its days: Meta charged `charged` of its currency, and that cost `paidDzd`. */
export interface AdAccountRealCost {
  id: string;
  accountId: string;
  validFrom: string;
  charged: number;
  paidDzd: number;
  dinarsPerUnit: number;
  createdAt: string;
}

export interface AdAccount {
  accountId: string;
  connectionId: string | null;
  name: string;
  currency: string;
  timezoneName: string;
  timezoneOffsetHours: number | null;
  accountStatus: number | null;
  followed: boolean;
  followedAt: string | null;
  backfillFrom: string | null;
  backfilledFrom: string | null;
  entitiesSyncedAt: string | null;
  recentSyncedAt: string | null;
  retryAfter: string | null;
  errorKind: string | null;
  errorMessage: string | null;
  errorAt: string | null;
  lastRun: AdsSyncRun | null;
}

export interface MoneyIn {
  currency: string;
  amount: number;
}

export interface ReportMetrics {
  spendDzd: number;
  unratedSpend: MoneyIn[];
  spendOwn: MoneyIn[];
  impressions: number;
  linkClicks: number;
  landingPageViews: number;
  videoPlays: number;
  video3sViews: number;
  videoThruplays: number;
  metaPurchases: number;
  metaPurchaseValueOwn: MoneyIn[];
  metaLeads: number;
  metaMessaging: number;
  orders: number;
  confirmed: number;
  cancelled: number;
  shipped: number;
  delivered: number;
  returned: number;
  deliveryCancelled: number;
  inProgress: number;
  /** DZD the orders were placed for. */
  orderValue: number;
  /** Open orders not confirmed yet and not handed over. */
  toConfirm: number;
  /** Orders repeating the same customer's order of the same product within the 24 hours before, not cancelled. */
  repeats: number;
  /** Orders Wocart's server reported to Meta as a purchase. */
  sentToMeta: number;
  collected: number;
  goodsCost: number;
  unknownCostUnits: number;
  deliveryCost: number;
  estimatedDeliveryCost: number;
  unknownDeliveryCost: number;
}

export interface ReportDerived {
  spend: number | null;
  contribution: number | null;
  costPerOrder: number | null;
  costPerConfirmed: number | null;
  costPerDelivered: number | null;
  confirmationRate: number | null;
  deliveryRate: number | null;
  maturity: number | null;
  hookRate: number | null;
  holdRate: number | null;
  clickToOrder: number | null;
  roas: number | null;
  orderedRoas: number | null;
  metaRoas: number | null;
}

export interface ReportPart {
  metrics: ReportMetrics;
  derived: ReportDerived;
}

export interface ReportRow extends ReportPart {
  level: "campaign" | "adset" | "ad";
  /** What Meta counts as the row's result; null when unknown or mixed. */
  resultKind?: "purchases" | "leads" | "messaging" | null;
  id: string;
  name: string;
  accountId: string | null;
  campaignId: string | null;
  adsetId: string | null;
  effectiveStatus: string | null;
  thumbnailUrl: string | null;
  carriesAdId: boolean | null;
}

export interface AdsReport {
  period: { from: string; to: string };
  /** What Meta counts as the result of every campaign shown, when they agree. */
  resultKind?: "purchases" | "leads" | "messaging" | null;
  totals: ReportPart;
  campaigns: ReportRow[];
  adsets: ReportRow[];
  ads: ReportRow[];
  ordersFromUnknownAds: ReportPart;
  spendWithoutOrders: ReportPart & { ads: number; adsWithoutTemplate: number };
  accounts: { accountId: string; name: string; currency: string; timezoneName: string; followed: boolean; errorKind?: string | null; recentSyncedAt?: string | null }[];
  /** Each followed ad account with spend or orders: Meta's amount in its currency, its cost in dinars, its ads' orders. */
  byAccount?: (ReportPart & { accountId: string; name: string; currency: string })[];
  tracking: { activeAdsWithoutTemplate: { count: number; names: string[] }; adOrdersWithoutAdId: number; accountsWithErrors: number; ordersFromUnfollowedAccounts?: number; accountsAtMetaPrice?: string[]; repeatOrders?: number; repeatOrdersSent?: number };
  /** By wilaya as Meta draws Algeria (1984); null: spend Meta could not place, or orders without a wilaya. */
  wilayas: (ReportPart & { wilayaId: number | null })[];
  /** By product; null when the period has too many order lines to read at once. */
  products?: ProductRow[] | null;
  /** By placement: Meta's spend there beside the orders whose click came from there; null: orders whose click did not say. */
  placements?: (ReportPart & { placement: Placement | null })[];
  /** Meta's split of the spend by video or image, headline and primary text: Meta's count only. */
  creatives?: Record<CreativeKind, CreativesPart>;
}

export type Placement =
  | "facebook_feed"
  | "facebook_reels"
  | "facebook_stories"
  | "facebook_elsewhere"
  | "instagram_feed"
  | "instagram_reels"
  | "instagram_stories"
  | "instagram_elsewhere"
  | "messenger"
  | "audience_network"
  | "threads"
  | "whatsapp"
  | "other";

export type CreativeKind = "media" | "titles" | "bodies";

export interface CreativeRow extends ReportPart {
  key: string;
  kind: "video" | "image" | "title" | "body";
  name: string | null;
  text: string | null;
  thumbnailUrl: string | null;
  /** The ads that showed it in the period. */
  ads: number;
  /** Each of those ads, with Meta's split of its numbers for this one; the most spent first. */
  inAds: (ReportPart & { id: string; name: string })[];
  /** The ad shows this one video and Meta does not split it: the row is the whole ad, its orders included. */
  wholeAd?: boolean;
}

export interface CreativesPart {
  rows: CreativeRow[];
  /** The spend Meta split this way, and all the spend, in dinars. */
  splitDzd: number;
  totalDzd: number;
}

/** A product's orders placed in the period, all channels, and the ad spend its ads' links set against it. */
export interface ProductRow {
  productId: string | null;
  name: string;
  orders: number;
  adOrders: number;
  shipped: number;
  delivered: number;
  returned: number;
  revenue: number;
  goodsCost: number;
  unknownCostUnits: number;
  deliveryCost: number;
  returnCost: number;
  unknownDeliveryCost: number;
  /** DZD; null when part of it has no exchange rate. */
  spend: number | null;
  costPerAdOrder: number | null;
  /** The most an order may cost in ads before the product loses money on it. */
  breakEven: number | null;
  marginPerDelivered: number | null;
  deliveryRate: number | null;
}
