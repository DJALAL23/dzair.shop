/**
 * The ads report: each ad's spend beside the orders it brought and what
 * became of them, in dinars.
 *
 * **Two lenses, never added together.** "Meta says" is Meta's own count of
 * results (its default window, the number Ads Manager shows). "Wocart
 * measured" is the store's orders tied to the ad by its click
 * (`order_attribution.ad_id`), followed to their real outcome.
 *
 * **Which orders.** The orders placed in the period (Algeria store days),
 * whatever became of them since: a period's results keep improving as its
 * parcels arrive, and `maturity` says how far they have got. Spend is
 * counted on the ad account's own days in the same dates.
 *
 * **Money, one source each** (docs: 05 "one picture"):
 * - spend: Meta's, in the account's currency, at the merchant's own rate on
 *   that day for USD and EUR; a day without a rate is left out and named,
 *   never guessed;
 * - collected: the shipment's `cod_amount` on delivered parcels;
 * - goods: `order_products.unit_cost` × units kept, on delivered parcels;
 *   a unit without a cost is counted, never priced at zero;
 * - delivery: the carrier's price frozen on the parcel (`shipping_cost` when
 *   delivered, `return_fee` when returned), a driver's fee for a driver
 *   parcel; without a carrier price, the shipping profile's price charged on
 *   the order, **labelled estimate**; free delivery has no estimate and is
 *   counted as unknown;
 * - contribution: collected − goods − delivery − spend, and only when the
 *   spend could be counted in dinars.
 */

import { and, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { AppDb } from "../db/client";
import { exchangeRates, marketingAccounts, marketingDaily, marketingDailyRegions, marketingObjects, orderAttribution, orders, shipments } from "../db/schema";
import { nextStoreDay, storeDayStart } from "../time/store-day";
import { displayName } from "./meta/entities";
import { historicWilaya } from "./meta/regions";

export interface Period {
  /** First and last store day (and ad-account day), both included. */
  from: string;
  to: string;
}

/** One ad's numbers on one of its account's days, as kept. */
export interface SpendFact {
  adId: string;
  adsetId: string;
  campaignId: string;
  accountId: string;
  day: string;
  currency: string;
  spendMicros: number;
  impressions: number;
  linkClicks: number;
  landingPageViews: number;
  videoPlays: number;
  video3sViews: number;
  videoThruplays: number;
  purchases: number;
  purchaseValueMicros: number;
  leads: number;
  messagingStarted: number;
}

/** One order tied to an ad, with its parcel and what its kept units cost. */
export interface OrderFact {
  orderId: string;
  adId: string;
  status: string;
  confirmedAt: string | null;
  deliveryFee: number;
  shipmentKind: string | null;
  handoffState: string | null;
  deliveredAt: string | null;
  returnedAt: string | null;
  cancelledAt: string | null;
  codAmount: number | null;
  shippingCost: number | null;
  returnFee: number | null;
  driverFee: number | null;
  /** Σ unit_cost × units kept, over the lines whose cost is known. */
  goodsCost: number;
  /** Units kept whose cost is not known. */
  unknownCostUnits: number;
  /** The order's wilaya (69-wilaya map), null when it has none. */
  wilayaId: number | null;
}

/** A campaign's spend in one of Meta's regions on one day; `wilayaId` is the 1984 wilaya, null when Meta could not place it. */
export interface RegionFact {
  campaignId: string;
  accountId: string;
  day: string;
  currency: string;
  wilayaId: number | null;
  spendMicros: number;
  impressions: number;
  linkClicks: number;
}

/** What one dollar or euro cost the merchant, in dinar centimes, from a day on. */
export interface RateFact {
  currency: string;
  centimesPerUnit: number;
  validFrom: string;
}

export type Outcome = "cancelled" | "delivered" | "returned" | "delivery_cancelled" | "in_progress";

/** Where an order stands, in the words the report counts. */
export function outcomeOf(order: Pick<OrderFact, "status" | "handoffState" | "deliveredAt" | "returnedAt" | "cancelledAt">): Outcome {
  if (order.handoffState === "accepted") {
    if (order.returnedAt) return "returned";
    if (order.deliveredAt) return "delivered";
    if (order.cancelledAt) return "delivery_cancelled";
    return "in_progress";
  }
  return order.status === "cancelled" ? "cancelled" : "in_progress";
}

/** Whether the order was ever confirmed: its first confirmation is kept, and an order sent to a carrier or driver was. */
export function wasConfirmed(order: Pick<OrderFact, "status" | "confirmedAt" | "shipmentKind">): boolean {
  return order.confirmedAt !== null || order.status === "confirmed" || order.status === "preparing" || order.status === "ready" || order.shipmentKind !== null;
}

/** What delivering (or bringing back) the parcel cost, and how sure that is. */
export function deliveryCostOf(order: OrderFact): { amount: number; source: "carrier" | "driver" | "estimate" } | null {
  const outcome = outcomeOf(order);
  if (outcome !== "delivered" && outcome !== "returned") return null;
  if (order.shipmentKind === "driver") return order.driverFee !== null ? { amount: order.driverFee, source: "driver" } : null;
  const carrier = outcome === "delivered" ? order.shippingCost : order.returnFee;
  if (carrier !== null) return { amount: carrier, source: "carrier" };
  if (outcome === "delivered" && order.deliveryFee > 0) return { amount: order.deliveryFee, source: "estimate" };
  return null;
}

/** The rate in force for a currency on a day; 100 centimes for a dinar; null when none was set. */
export function centimesPerUnit(rates: readonly RateFact[], currency: string, day: string): number | null {
  if (currency === "DZD") return 100;
  let best: RateFact | null = null;
  for (const rate of rates) if (rate.currency === currency && rate.validFrom <= day && (!best || rate.validFrom > best.validFrom)) best = rate;
  return best?.centimesPerUnit ?? null;
}

export interface Money {
  /** In the account's currency, major units. */
  currency: string;
  amount: number;
}

export interface ReportMetrics {
  /** Spend counted in dinars (to the centime, as a decimal). */
  spendDzd: number;
  /** Spend that could not be counted in dinars: a foreign currency without a rate on those days, or one Wocart has no rate for. */
  unratedSpend: Money[];
  /** Spend in the accounts' own currencies. */
  spendOwn: Money[];
  impressions: number;
  linkClicks: number;
  landingPageViews: number;
  videoPlays: number;
  video3sViews: number;
  videoThruplays: number;
  /** Meta says (default window). */
  metaPurchases: number;
  metaLeads: number;
  metaMessaging: number;
  /** Wocart measured. */
  orders: number;
  confirmed: number;
  cancelled: number;
  shipped: number;
  delivered: number;
  returned: number;
  deliveryCancelled: number;
  inProgress: number;
  collected: number;
  goodsCost: number;
  unknownCostUnits: number;
  deliveryCost: number;
  /** The part of `deliveryCost` that is the shipping profile's price, not a carrier's. */
  estimatedDeliveryCost: number;
  /** Delivered or returned parcels whose delivery cost is not known at all. */
  unknownDeliveryCost: number;
}

export const emptyMetrics = (): ReportMetrics => ({
  spendDzd: 0,
  unratedSpend: [],
  spendOwn: [],
  impressions: 0,
  linkClicks: 0,
  landingPageViews: 0,
  videoPlays: 0,
  video3sViews: 0,
  videoThruplays: 0,
  metaPurchases: 0,
  metaLeads: 0,
  metaMessaging: 0,
  orders: 0,
  confirmed: 0,
  cancelled: 0,
  shipped: 0,
  delivered: 0,
  returned: 0,
  deliveryCancelled: 0,
  inProgress: 0,
  collected: 0,
  goodsCost: 0,
  unknownCostUnits: 0,
  deliveryCost: 0,
  estimatedDeliveryCost: 0,
  unknownDeliveryCost: 0,
});

function addMoney(list: Money[], currency: string, amount: number): void {
  if (amount === 0) return;
  const found = list.find((m) => m.currency === currency);
  if (found) found.amount += amount;
  else list.push({ currency, amount });
}

/** Adds one day of spend to the metrics, converted at the day's rate. */
export function addSpend(metrics: ReportMetrics, fact: SpendFact, rates: readonly RateFact[]): void {
  const own = fact.spendMicros / 1_000_000;
  addMoney(metrics.spendOwn, fact.currency, own);
  const rate = centimesPerUnit(rates, fact.currency, fact.day);
  if (rate === null) addMoney(metrics.unratedSpend, fact.currency, own);
  else metrics.spendDzd += (fact.spendMicros * rate) / 100_000_000;
  metrics.impressions += fact.impressions;
  metrics.linkClicks += fact.linkClicks;
  metrics.landingPageViews += fact.landingPageViews;
  metrics.videoPlays += fact.videoPlays;
  metrics.video3sViews += fact.video3sViews;
  metrics.videoThruplays += fact.videoThruplays;
  metrics.metaPurchases += fact.purchases;
  metrics.metaLeads += fact.leads;
  metrics.metaMessaging += fact.messagingStarted;
}

/** Adds one order and what became of it. */
export function addOrder(metrics: ReportMetrics, order: OrderFact): void {
  metrics.orders += 1;
  if (wasConfirmed(order)) metrics.confirmed += 1;
  const outcome = outcomeOf(order);
  if (order.handoffState === "accepted") metrics.shipped += 1;
  if (outcome === "cancelled") metrics.cancelled += 1;
  else if (outcome === "delivered") metrics.delivered += 1;
  else if (outcome === "returned") metrics.returned += 1;
  else if (outcome === "delivery_cancelled") metrics.deliveryCancelled += 1;
  else metrics.inProgress += 1;
  if (outcome === "delivered") {
    metrics.collected += order.codAmount ?? 0;
    metrics.goodsCost += order.goodsCost;
    metrics.unknownCostUnits += order.unknownCostUnits;
  }
  if (outcome === "delivered" || outcome === "returned") {
    const cost = deliveryCostOf(order);
    if (cost === null) metrics.unknownDeliveryCost += 1;
    else {
      metrics.deliveryCost += cost.amount;
      if (cost.source === "estimate") metrics.estimatedDeliveryCost += cost.amount;
    }
  }
}

/** Adds one set of metrics into another (a campaign from its ads, the store from its campaigns). */
export function mergeMetrics(into: ReportMetrics, from: ReportMetrics): ReportMetrics {
  for (const key of Object.keys(into) as (keyof ReportMetrics)[]) {
    const value = from[key];
    if (typeof value === "number") (into[key] as number) += value;
  }
  for (const money of from.unratedSpend) addMoney(into.unratedSpend, money.currency, money.amount);
  for (const money of from.spendOwn) addMoney(into.spendOwn, money.currency, money.amount);
  return into;
}

export interface Derived {
  /** Dinars; null when part of the spend could not be counted in dinars. */
  spend: number | null;
  contribution: number | null;
  costPerOrder: number | null;
  costPerConfirmed: number | null;
  costPerDelivered: number | null;
  confirmationRate: number | null;
  /** Of the parcels whose delivery ended, the share delivered (Wocart's Delivery Rate). */
  deliveryRate: number | null;
  /** Of the orders, the share whose story has ended (delivered, returned, cancelled). */
  maturity: number | null;
  /** 3-second video views ÷ impressions. */
  hookRate: number | null;
  /** ThruPlays ÷ 3-second video views. */
  holdRate: number | null;
  clickToOrder: number | null;
}

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The figures read from the metrics: rates and costs per order, and the contribution. */
export function derive(m: ReportMetrics): Derived {
  const spend = m.unratedSpend.length === 0 ? round2(m.spendDzd) : null;
  const ended = m.delivered + m.returned;
  return {
    spend,
    contribution: spend === null ? null : round2(m.collected - m.goodsCost - m.deliveryCost - m.spendDzd),
    costPerOrder: spend === null ? null : ratio(spend, m.orders),
    costPerConfirmed: spend === null ? null : ratio(spend, m.confirmed),
    costPerDelivered: spend === null ? null : ratio(spend, m.delivered),
    confirmationRate: ratio(m.confirmed, m.orders),
    deliveryRate: ratio(m.delivered, ended),
    maturity: ratio(m.delivered + m.returned + m.cancelled + m.deliveryCancelled, m.orders),
    hookRate: ratio(m.video3sViews, m.impressions),
    holdRate: ratio(m.videoThruplays, m.video3sViews),
    clickToOrder: ratio(m.orders, m.linkClicks),
  };
}

export interface AdInfo {
  name: string;
  adsetId: string | null;
  campaignId: string | null;
  accountId: string;
  effectiveStatus: string | null;
  thumbnailUrl: string | null;
  thumbnailExpiresAt: string | null;
  carriesAdId: boolean | null;
  link: string | null;
  videoId: string | null;
}

export interface ReportRow {
  level: "campaign" | "adset" | "ad";
  id: string;
  name: string;
  accountId: string | null;
  campaignId: string | null;
  adsetId: string | null;
  effectiveStatus: string | null;
  thumbnailUrl: string | null;
  carriesAdId: boolean | null;
  /** The page an ad sends people to, when Meta gives it. */
  link?: string | null;
  metrics: ReportMetrics;
  derived: Derived;
}

export interface AdsReport {
  period: Period;
  totals: { metrics: ReportMetrics; derived: Derived };
  campaigns: ReportRow[];
  adsets: ReportRow[];
  ads: ReportRow[];
  /** Orders tied to an ad id no followed account knows (another account, or one not synced yet). */
  ordersFromUnknownAds: { metrics: ReportMetrics; derived: Derived };
  /** Spend on ads that brought no order Wocart could tie to them in the period. */
  spendWithoutOrders: { metrics: ReportMetrics; derived: Derived; ads: number; adsWithoutTemplate: number };
  accounts: { accountId: string; name: string; currency: string; timezoneName: string; followed: boolean; errorKind?: string | null; recentSyncedAt?: string | null }[];
  /** By product, with its break-even cost per order (products.ts); null when the period has too many lines to read whole. */
  products?: import("./products").ProductRow[] | null;
  /** What keeps the numbers from being whole, each with its size. */
  tracking: {
    /** Active ads of followed accounts whose URL parameters do not name the ad: their orders can never be tied. */
    activeAdsWithoutTemplate: { count: number; names: string[] };
    /** Orders in the period from a Meta ad click that carried no ad id (ads without the URL parameters). */
    adOrdersWithoutAdId: number;
    /** Followed accounts whose last sync stopped on a refusal. */
    accountsWithErrors: number;
  };
  /**
   * By wilaya, as Meta draws Algeria (the 48 of 1984): Meta's spend in the
   * region beside the orders from it that an ad brought. A wilaya created
   * since counts in the one it was cut from; `wilayaId` null is spend Meta
   * could not place, or orders without a wilaya.
   */
  wilayas: { wilayaId: number | null; metrics: ReportMetrics; derived: Derived }[];
}

export interface ReportFacts {
  /** Orders in the period from a Meta ad click without an ad id. */
  adOrdersWithoutAdId?: number;
  spend: SpendFact[];
  /** Spend by Meta's region; absent before the report read regions. */
  regions?: RegionFact[];
  orders: OrderFact[];
  rates: RateFact[];
  objects: Map<string, { level: string; name: string; campaignId: string | null; adsetId: string | null; accountId: string; effectiveStatus: string | null; thumbnailUrl: string | null; thumbnailExpiresAt: string | null; carriesAdId: boolean | null; link?: string | null }>;
  accounts: AdsReport["accounts"];
}

/** The report, from the facts: pure, so every number can be checked by hand. */
export function buildAdsReport(period: Period, facts: ReportFacts, now: string = new Date().toISOString()): AdsReport {
  const byAd = new Map<string, ReportMetrics>();
  const parents = new Map<string, { adsetId: string; campaignId: string; accountId: string }>();
  const metricsOf = (adId: string) => {
    let m = byAd.get(adId);
    if (!m) byAd.set(adId, (m = emptyMetrics()));
    return m;
  };
  for (const fact of facts.spend) {
    addSpend(metricsOf(fact.adId), fact, facts.rates);
    parents.set(fact.adId, { adsetId: fact.adsetId, campaignId: fact.campaignId, accountId: fact.accountId });
  }
  const unknown = emptyMetrics();
  for (const order of facts.orders) {
    const known = parents.has(order.adId) || facts.objects.get(order.adId)?.level === "ad";
    addOrder(known ? metricsOf(order.adId) : unknown, order);
  }

  const visible = (url: string | null, expires: string | null) => (url && (!expires || expires > now) ? url : null);
  /** A row with nothing in it: no spend, no impression, no order, no result of Meta's. */
  const empty = (m: ReportMetrics) => m.spendOwn.length === 0 && m.impressions === 0 && m.orders === 0 && m.metaPurchases + m.metaLeads + m.metaMessaging === 0;
  const ads: ReportRow[] = [];
  for (const [adId, metrics] of byAd) {
    if (empty(metrics)) continue;
    const object = facts.objects.get(adId);
    const parent = parents.get(adId);
    ads.push({
      level: "ad",
      id: adId,
      name: object ? displayName(object.name) : adId,
      accountId: parent?.accountId ?? object?.accountId ?? null,
      campaignId: parent?.campaignId ?? object?.campaignId ?? null,
      adsetId: parent?.adsetId ?? object?.adsetId ?? null,
      effectiveStatus: object?.effectiveStatus ?? null,
      thumbnailUrl: object ? visible(object.thumbnailUrl, object.thumbnailExpiresAt) : null,
      carriesAdId: object?.carriesAdId ?? null,
      link: object?.link ?? null,
      metrics,
      derived: derive(metrics),
    });
  }

  const rollUp = (level: "adset" | "campaign") => {
    const groups = new Map<string, ReportMetrics>();
    const accountOf = new Map<string, string | null>();
    const campaignOf = new Map<string, string | null>();
    for (const ad of ads) {
      const id = level === "adset" ? ad.adsetId : ad.campaignId;
      if (!id) continue;
      if (!groups.has(id)) groups.set(id, emptyMetrics());
      mergeMetrics(groups.get(id)!, ad.metrics);
      accountOf.set(id, ad.accountId);
      campaignOf.set(id, ad.campaignId);
    }
    return [...groups].map(([id, metrics]): ReportRow => {
      const object = facts.objects.get(id);
      return {
        level,
        id,
        name: object ? displayName(object.name) : id,
        accountId: accountOf.get(id) ?? object?.accountId ?? null,
        campaignId: level === "adset" ? campaignOf.get(id) ?? object?.campaignId ?? null : id,
        adsetId: level === "adset" ? id : null,
        effectiveStatus: object?.effectiveStatus ?? null,
        thumbnailUrl: null,
        carriesAdId: null,
        metrics,
        derived: derive(metrics),
      };
    });
  };

  const totals = emptyMetrics();
  for (const ad of ads) mergeMetrics(totals, ad.metrics);
  mergeMetrics(totals, unknown);

  const without = emptyMetrics();
  let withoutAds = 0;
  let withoutTemplate = 0;
  for (const ad of ads) {
    if (ad.metrics.orders > 0 || (ad.metrics.spendOwn.length === 0 && ad.metrics.impressions === 0)) continue;
    mergeMetrics(without, ad.metrics);
    withoutAds += 1;
    if (ad.carriesAdId === false) withoutTemplate += 1;
  }

  const byWilaya = new Map<number | null, ReportMetrics>();
  const wilayaMetrics = (id: number | null) => {
    let m = byWilaya.get(id);
    if (!m) byWilaya.set(id, (m = emptyMetrics()));
    return m;
  };
  for (const region of facts.regions ?? []) {
    addSpend(wilayaMetrics(region.wilayaId), { ...region, adId: "", adsetId: "", landingPageViews: 0, videoPlays: 0, video3sViews: 0, videoThruplays: 0, purchases: 0, purchaseValueMicros: 0, leads: 0, messagingStarted: 0 }, facts.rates);
  }
  for (const order of facts.orders) addOrder(wilayaMetrics(order.wilayaId === null ? null : historicWilaya(order.wilayaId)), order);
  const wilayas = [...byWilaya]
    .filter(([, m]) => !empty(m))
    .map(([wilayaId, metrics]) => ({ wilayaId, metrics, derived: derive(metrics) }))
    .sort((a, b) => b.metrics.spendDzd - a.metrics.spendDzd || b.metrics.orders - a.metrics.orders || (a.wilayaId ?? 99) - (b.wilayaId ?? 99));

  const followedAccounts = new Set(facts.accounts.filter((a) => a.followed).map((a) => a.accountId));
  const untemplated = [...facts.objects.values()].filter((o) => o.level === "ad" && o.effectiveStatus === "ACTIVE" && o.carriesAdId === false && followedAccounts.has(o.accountId));
  const tracking = {
    activeAdsWithoutTemplate: { count: untemplated.length, names: untemplated.slice(0, 10).map((o) => displayName(o.name)) },
    adOrdersWithoutAdId: facts.adOrdersWithoutAdId ?? 0,
    accountsWithErrors: facts.accounts.filter((a) => a.followed && a.errorKind).length,
  };

  const bySpend = (a: ReportRow, b: ReportRow) => b.metrics.spendDzd - a.metrics.spendDzd || b.metrics.orders - a.metrics.orders || a.id.localeCompare(b.id);
  return {
    period,
    totals: { metrics: totals, derived: derive(totals) },
    campaigns: rollUp("campaign").sort(bySpend),
    adsets: rollUp("adset").sort(bySpend),
    ads: ads.sort(bySpend),
    ordersFromUnknownAds: { metrics: unknown, derived: derive(unknown) },
    spendWithoutOrders: { metrics: without, derived: derive(without), ads: withoutAds, adsWithoutTemplate: withoutTemplate },
    accounts: facts.accounts,
    tracking,
    wilayas,
  };
}

/** Reads the facts of a period in one batch. Orders by their store day of placement; spend by its account day. */
export async function loadReportFacts(db: AppDb, period: Period): Promise<ReportFacts> {
  const start = storeDayStart(period.from);
  const end = storeDayStart(nextStoreDay(period.to));
  // Only the period's orders' lines: never a scan of every line the store ever sold.
  const goods = db
    .select({
      orderId: sql<string>`op.order_id`.as("goods_order_id"),
      known: sql<number>`coalesce(sum(CASE WHEN op.unit_cost IS NOT NULL THEN op.unit_cost * (op.quantity - op.returned_quantity) ELSE 0 END), 0)`.as("known"),
      unknown: sql<number>`coalesce(sum(CASE WHEN op.unit_cost IS NULL THEN op.quantity - op.returned_quantity ELSE 0 END), 0)`.as("unknown"),
    })
    .from(sql`order_products op JOIN orders po ON po.id = op.order_id`)
    .where(sql`po.created_at >= ${start} AND po.created_at < ${end}`)
    .groupBy(sql`op.order_id`)
    .as("goods");
  const [spend, tied, rates, objects, accounts, regions, untied] = await db.batch([
    db
      .select({
        adId: marketingDaily.adId,
        adsetId: marketingDaily.adsetId,
        campaignId: marketingDaily.campaignId,
        accountId: marketingDaily.accountId,
        day: marketingDaily.day,
        currency: marketingDaily.currency,
        spendMicros: marketingDaily.spendMicros,
        impressions: marketingDaily.impressions,
        linkClicks: marketingDaily.linkClicks,
        landingPageViews: marketingDaily.landingPageViews,
        videoPlays: marketingDaily.videoPlays,
        video3sViews: marketingDaily.video3sViews,
        videoThruplays: marketingDaily.videoThruplays,
        purchases: marketingDaily.purchases,
        purchaseValueMicros: marketingDaily.purchaseValueMicros,
        leads: marketingDaily.leads,
        messagingStarted: marketingDaily.messagingStarted,
      })
      .from(marketingDaily)
      .where(and(eq(marketingDaily.platform, "meta"), sql`${marketingDaily.day} BETWEEN ${period.from} AND ${period.to}`)),
    db
      .select({
        orderId: orders.id,
        adId: orderAttribution.adId,
        status: orders.status,
        confirmedAt: orders.confirmedAt,
        deliveryFee: orders.deliveryFee,
        shipmentKind: shipments.kind,
        handoffState: shipments.handoffState,
        deliveredAt: shipments.deliveredAt,
        returnedAt: shipments.returnedAt,
        cancelledAt: shipments.cancelledAt,
        codAmount: shipments.codAmount,
        shippingCost: shipments.shippingCost,
        returnFee: shipments.returnFee,
        driverFee: shipments.driverFee,
        goodsCost: sql<number>`coalesce(${goods.known}, 0)`,
        unknownCostUnits: sql<number>`coalesce(${goods.unknown}, 0)`,
        wilayaId: orders.wilayaId,
      })
      .from(orderAttribution)
      .innerJoin(orders, eq(orders.id, orderAttribution.orderId))
      .leftJoin(shipments, eq(shipments.orderId, orders.id))
      .leftJoin(goods, eq(goods.orderId, orders.id))
      .where(and(isNotNull(orderAttribution.adId), gte(orders.createdAt, start), lt(orders.createdAt, end))),
    db.select({ currency: exchangeRates.currency, centimesPerUnit: exchangeRates.centimesPerUnit, validFrom: exchangeRates.validFrom }).from(exchangeRates),
    db
      .select({
        id: marketingObjects.objectId,
        level: marketingObjects.level,
        name: marketingObjects.name,
        campaignId: marketingObjects.campaignId,
        adsetId: marketingObjects.adsetId,
        accountId: marketingObjects.accountId,
        effectiveStatus: marketingObjects.effectiveStatus,
        thumbnailUrl: marketingObjects.thumbnailUrl,
        thumbnailExpiresAt: marketingObjects.thumbnailExpiresAt,
        carriesAdId: marketingObjects.carriesAdId,
        link: marketingObjects.link,
      })
      .from(marketingObjects)
      .where(and(eq(marketingObjects.platform, "meta"), inArray(marketingObjects.accountId, db.select({ id: marketingAccounts.accountId }).from(marketingAccounts).where(eq(marketingAccounts.platform, "meta"))))),
    db.select({ accountId: marketingAccounts.accountId, name: marketingAccounts.name, currency: marketingAccounts.currency, timezoneName: marketingAccounts.timezoneName, followed: marketingAccounts.followed, errorKind: marketingAccounts.errorKind, recentSyncedAt: marketingAccounts.recentSyncedAt }).from(marketingAccounts).where(eq(marketingAccounts.platform, "meta")),
    db
      .select({
        campaignId: marketingDailyRegions.campaignId,
        accountId: marketingDailyRegions.accountId,
        day: marketingDailyRegions.day,
        currency: marketingDailyRegions.currency,
        wilayaId: marketingDailyRegions.wilayaId,
        spendMicros: marketingDailyRegions.spendMicros,
        impressions: marketingDailyRegions.impressions,
        linkClicks: marketingDailyRegions.linkClicks,
      })
      .from(marketingDailyRegions)
      .where(and(eq(marketingDailyRegions.platform, "meta"), sql`${marketingDailyRegions.day} BETWEEN ${period.from} AND ${period.to}`)),
    db
      .select({ n: sql<number>`count(*)` })
      .from(orderAttribution)
      .innerJoin(orders, eq(orders.id, orderAttribution.orderId))
      .where(and(eq(orderAttribution.platform, "meta"), eq(orderAttribution.channel, "paid_social"), sql`${orderAttribution.adId} IS NULL`, gte(orders.createdAt, start), lt(orders.createdAt, end))),
  ]);
  return {
    spend: spend as SpendFact[],
    orders: (tied as (Omit<OrderFact, "adId"> & { adId: string | null })[]).map((o) => ({ ...o, adId: o.adId!, goodsCost: Number(o.goodsCost), unknownCostUnits: Number(o.unknownCostUnits) })),
    rates: rates as RateFact[],
    objects: new Map((objects as Array<{ id: string } & Parameters<ReportFacts["objects"]["set"]>[1]>).map(({ id, ...rest }) => [id, rest])),
    accounts: accounts as AdsReport["accounts"],
    regions: regions as RegionFact[],
    adOrdersWithoutAdId: Number((untied as { n: number }[])[0]?.n ?? 0),
  };
}
