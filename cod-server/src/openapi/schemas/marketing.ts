import { z } from "@hono/zod-openapi";
import { PLACEMENTS } from "../../../../cod-shared/marketing/placements";
import { MARKETING_ASSET_KINDS } from "../../../../cod-shared/db/schema";
import { CONNECTION_STATUSES, SYNC_CAUSES, SYNC_OUTCOMES } from "../../../../cod-shared/marketing/model";

export const AdsConnectionSchema = z
  .object({
    id: z.string(),
    platform: z.literal("meta"),
    label: z.string().openapi({ description: "The merchant's name for it, e.g. the Business Manager it comes from" }),
    subjectId: z.string().nullable().openapi({ description: "The Meta user or system user the token speaks for" }),
    subjectName: z.string().nullable(),
    tokenType: z.string().nullable().openapi({ description: "Meta's type: `SYSTEM_USER` (never expires), `USER`… Null when Meta would not say" }),
    scopes: z.array(z.string()).openapi({ description: "The permissions Meta says the token has" }),
    expiresAt: z.string().nullable().openapi({ description: "When the token stops working; null when it never does, or Meta would not say (see `tokenType`)" }),
    dataAccessExpiresAt: z.string().nullable(),
    status: z.enum(CONNECTION_STATUSES).openapi({ description: "`broken` once Meta refused the token: paste a new one" }),
    errorKind: z.string().nullable(),
    errorMessage: z.string().nullable().openapi({ description: "Meta's own words for the last refusal" }),
    checkedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi("AdsConnection");

export const AdsSyncRunSchema = z
  .object({
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    cause: z.enum(SYNC_CAUSES),
    outcome: z.enum(SYNC_OUTCOMES).nullable().openapi({ description: "`partial`: stopped to stay within limits, goes on at the next run" }),
    steps: z.array(z.string()),
    calls: z.number().int(),
    rowsWritten: z.number().int(),
    errorKind: z.string().nullable(),
    errorMessage: z.string().nullable(),
  })
  .openapi("AdsSyncRun");

export const AdAccountRealCostSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    validFrom: z.string().openapi({ description: "The ad account's first day it holds; it holds until the account's next one" }),
    charged: z.number().openapi({ description: "What Meta charged, in the ad account's currency" }),
    paidDzd: z.number().openapi({ description: "What that really cost, in dinars" }),
    dinarsPerUnit: z.number().openapi({ description: "What one unit of the account's currency really costs, in dinars: paidDzd ÷ charged" }),
    createdAt: z.string(),
  })
  .openapi("AdAccountRealCost", { description: "What an ad account's spend really costs the merchant, from one of its days: the report counts its spend at this, over the store's exchange rate" });

export const AdAccountSchema = z
  .object({
    accountId: z.string().openapi({ description: "Meta's ad account id, without `act_`" }),
    connectionId: z.string().nullable().openapi({ description: "Null once its connection was removed: its history stays" }),
    name: z.string(),
    currency: z.string().openapi({ description: "The currency Meta bills it in: every amount of it is in this currency" }),
    timezoneName: z.string().openapi({ description: "Its days are this time zone's, as Meta reports them" }),
    timezoneOffsetHours: z.number().nullable(),
    accountStatus: z.number().int().nullable().openapi({ description: "Meta's code: 1 active, 2 disabled, 3 unsettled…" }),
    followed: z.boolean(),
    followedAt: z.string().nullable(),
    backfillFrom: z.string().nullable().openapi({ description: "The first day (account day) asked for" }),
    backfilledFrom: z.string().nullable().openapi({ description: "The earliest day read so far" }),
    entitiesSyncedAt: z.string().nullable(),
    recentSyncedAt: z.string().nullable().openapi({ description: "When yesterday and today were last read" }),
    retryAfter: z.string().nullable().openapi({ description: "Meta asked to wait: no call before this time" }),
    errorKind: z.string().nullable(),
    errorMessage: z.string().nullable(),
    errorAt: z.string().nullable(),
    lastRun: AdsSyncRunSchema.nullable(),
  })
  .openapi("AdAccount");

const MoneySchema = z.object({ currency: z.string(), amount: z.number() });

export const AdsReportMetricsSchema = z
  .object({
    spendDzd: z.number().openapi({ description: "Spend counted in dinars, at the merchant's own rate on each day for USD and EUR" }),
    unratedSpend: z.array(MoneySchema).openapi({ description: "Spend that could not be counted in dinars: no rate on those days, or a currency without one" }),
    spendOwn: z.array(MoneySchema).openapi({ description: "Spend in the accounts' own currencies" }),
    impressions: z.number().int(),
    linkClicks: z.number().int(),
    landingPageViews: z.number().int(),
    videoPlays: z.number().int(),
    video3sViews: z.number().int(),
    videoThruplays: z.number().int(),
    metaPurchases: z.number().int().openapi({ description: "Meta says: website purchases in its default attribution window" }),
    metaPurchaseValueOwn: z.array(MoneySchema).openapi({ description: "Meta says: the value of its purchases, in the accounts' own currencies" }),
    metaLeads: z.number().int(),
    metaMessaging: z.number().int(),
    orders: z.number().int().openapi({ description: "Wocart measured: orders placed in the period and tied to the ad by its click" }),
    confirmed: z.number().int(),
    cancelled: z.number().int(),
    shipped: z.number().int(),
    delivered: z.number().int(),
    returned: z.number().int(),
    deliveryCancelled: z.number().int(),
    inProgress: z.number().int(),
    orderValue: z.number().openapi({ description: "DZD the orders were placed for: products net of coupons, plus delivery" }),
    toConfirm: z.number().int().openapi({ description: "Of the open orders, those not confirmed yet and not handed to a carrier or driver" }),
    repeats: z.number().int().openapi({ description: "Of the orders, those repeating the same customer's order of the same product placed within the 24 hours before, not cancelled" }),
    sentToMeta: z.number().int().openapi({ description: "Of the orders, those Wocart's server reported to Meta as a purchase when they were placed" }),
    collected: z.number().openapi({ description: "DZD collected on delivered parcels" }),
    goodsCost: z.number().openapi({ description: "DZD: what the units kept cost, as frozen on the order lines" }),
    unknownCostUnits: z.number().int(),
    deliveryCost: z.number(),
    estimatedDeliveryCost: z.number().openapi({ description: "The part of deliveryCost that is the shipping profile's price, not a carrier's" }),
    unknownDeliveryCost: z.number().int().openapi({ description: "Parcels whose delivery cost is not known" }),
  })
  .openapi("AdsReportMetrics");

export const AdsReportDerivedSchema = z
  .object({
    spend: z.number().nullable(),
    contribution: z.number().nullable().openapi({ description: "Collected − goods − delivery − spend; null when part of the spend could not be counted in dinars" }),
    costPerOrder: z.number().nullable(),
    costPerConfirmed: z.number().nullable(),
    costPerDelivered: z.number().nullable(),
    confirmationRate: z.number().nullable(),
    deliveryRate: z.number().nullable(),
    maturity: z.number().nullable().openapi({ description: "Share of the orders whose story has ended" }),
    hookRate: z.number().nullable(),
    holdRate: z.number().nullable(),
    clickToOrder: z.number().nullable(),
    roas: z.number().nullable().openapi({ description: "Cash collected on delivered orders ÷ ad spend in dinars" }),
    orderedRoas: z.number().nullable().openapi({ description: "What the orders were placed for ÷ ad spend: the ROAS if every order were delivered" }),
    metaRoas: z.number().nullable().openapi({ description: "Meta's own: purchase value ÷ spend in the row's one currency; null across currencies" }),
  })
  .openapi("AdsReportDerived");

const PartSchema = z.object({ metrics: AdsReportMetricsSchema, derived: AdsReportDerivedSchema });

const CreativesPartSchema = z.object({
  rows: z.array(
    PartSchema.extend({
      key: z.string().openapi({ description: "One video or image (`video:<id>`, `image:<hash>`), or one headline or primary text by its words" }),
      kind: z.enum(MARKETING_ASSET_KINDS),
      name: z.string().nullable().openapi({ description: "A video's or image's name in the ad account's library" }),
      text: z.string().nullable().openapi({ description: "A headline's or primary text's words" }),
      thumbnailUrl: z.string().nullable(),
      wholeAd: z.boolean().optional().openapi({ description: "An ad that shows one video Meta does not split: the row is the whole ad, its orders included" }),
      ads: z.number().int().openapi({ description: "The ads that showed it in the period" }),
      inAds: z
        .array(PartSchema.extend({ id: z.string(), name: z.string() }))
        .openapi({ description: "Each ad that showed it, with Meta's split of that ad's numbers for it; the most spent first" }),
    }),
  ),
  splitDzd: z.number().openapi({ description: "The spend Meta split this way, in dinars" }),
  totalDzd: z.number().openapi({ description: "All the spend, in dinars: Meta does not split every ad" }),
});

const ResultKindSchema = z.enum(["purchases", "leads", "messaging"]).nullable().openapi({ description: "What Meta counts as the result, from the ad set's optimisation event or the campaign's objective; null when unknown or mixed" });

export const AdsReportRowSchema = z
  .object({
    level: z.enum(["campaign", "adset", "ad"]),
    resultKind: ResultKindSchema.optional(),
    id: z.string(),
    name: z.string(),
    accountId: z.string().nullable(),
    campaignId: z.string().nullable(),
    adsetId: z.string().nullable(),
    effectiveStatus: z.string().nullable(),
    thumbnailUrl: z.string().nullable().openapi({ description: "Meta's picture of the ad, while its signed link still works" }),
    carriesAdId: z.boolean().nullable().openapi({ description: "Whether the ad's URL parameters tell Wocart which ad it is" }),
    link: z.string().nullable().optional().openapi({ description: "The page the ad sends people to, when Meta gives it" }),
    metrics: AdsReportMetricsSchema,
    derived: AdsReportDerivedSchema,
  })
  .openapi("AdsReportRow");

export const AdsReportSchema = z
  .object({
    period: z.object({ from: z.string(), to: z.string() }),
    resultKind: ResultKindSchema,
    totals: PartSchema,
    campaigns: z.array(AdsReportRowSchema),
    adsets: z.array(AdsReportRowSchema),
    ads: z.array(AdsReportRowSchema),
    ordersFromUnknownAds: PartSchema,
    spendWithoutOrders: PartSchema.extend({ ads: z.number().int(), adsWithoutTemplate: z.number().int() }),
    accounts: z.array(z.object({ accountId: z.string(), name: z.string(), currency: z.string(), timezoneName: z.string(), followed: z.boolean(), errorKind: z.string().nullable().optional(), recentSyncedAt: z.string().nullable().optional() })),
    byAccount: z
      .array(PartSchema.extend({ accountId: z.string(), name: z.string(), currency: z.string() }))
      .openapi({ description: "Each followed ad account with spend or orders in the period: Meta's amount in its own currency (spendOwn), what it cost in dinars (spendDzd), and its ads' orders" }),
    products: z
      .array(
        z.object({
          productId: z.string().nullable(),
          name: z.string(),
          orders: z.number().int().openapi({ description: "Orders placed in the period with this product, all channels" }),
          adOrders: z.number().int().openapi({ description: "Of them, those an ad's click brought" }),
          shipped: z.number().int(),
          delivered: z.number().int(),
          returned: z.number().int(),
          revenue: z.number(),
          goodsCost: z.number(),
          unknownCostUnits: z.number().int(),
          deliveryCost: z.number(),
          returnCost: z.number(),
          unknownDeliveryCost: z.number().int(),
          spend: z.number().nullable().openapi({ description: "Ad spend of the ads whose link is this product's landing page or page, DZD; null when part of it has no rate" }),
          costPerAdOrder: z.number().nullable(),
          breakEven: z.number().nullable().openapi({ description: "The most an order may cost in ads before the product loses money on it: c × (d × M − (1 − d) × R)" }),
          marginPerDelivered: z.number().nullable(),
          deliveryRate: z.number().nullable(),
        }),
      )
      .nullable()
      .optional()
      .openapi({ description: "By product; null when the period has too many order lines to read whole (choose a shorter one)" }),
    tracking: z
      .object({
        activeAdsWithoutTemplate: z.object({ count: z.number().int(), names: z.array(z.string()) }).openapi({ description: "Active ads whose URL parameters do not name the ad: their orders can never be tied" }),
        adOrdersWithoutAdId: z.number().int().openapi({ description: "Orders in the period from a Meta ad click that carried no ad id" }),
        accountsWithErrors: z.number().int(),
        ordersFromUnfollowedAccounts: z.number().int().openapi({ description: "Orders in the period from ads of ad accounts no longer followed: left out of every number until the account is followed again" }),
        accountsAtMetaPrice: z.array(z.string()).openapi({ description: "Followed dinar ad accounts whose spend in the period is counted at face value: no Real Cost was set for those days" }),
        repeatOrders: z.number().int().openapi({ description: "Open orders from ads that repeat the same customer's order of the same product placed within the 24 hours before: a duplicate, or a second real order, until the team calls" }),
        repeatOrdersSent: z.number().int().openapi({ description: "Of the repeat orders, those still reported to Meta as a purchase (placed before repeats were held back)" }),
      })
      .openapi({ description: "What keeps the numbers from being whole" }),
    wilayas: z
      .array(PartSchema.extend({ wilayaId: z.number().int().nullable() }))
      .openapi({ description: "By wilaya as Meta draws Algeria (the 48 of 1984): Meta's spend in the region beside the orders from it. A newer wilaya counts in the one it was cut from; null is spend Meta could not place, or orders without a wilaya" }),
    placements: z
      .array(PartSchema.extend({ placement: z.enum(PLACEMENTS).nullable() }))
      .openapi({ description: "By placement: Meta's spend where it showed the ads beside the orders whose click came from there (the link's `{{placement}}`). Null is the orders whose click did not say" }),
    creatives: z
      .object({ media: CreativesPartSchema, titles: CreativesPartSchema, bodies: CreativesPartSchema })
      .openapi({ description: "Meta's split of the spend by the video or image, headline and primary text it showed. Meta's count only: an order cannot be tied to one video of an ad that shows several" }),
  })
  .openapi("AdsReport");
