/**
 * The ads report's metrics and the figures read from them: pure, with no
 * database, so the dashboard adds rows up exactly as the server does.
 */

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
  /** Meta says: the value of those purchases, in the accounts' own currencies (Meta converts what the pixel sent). */
  metaPurchaseValueOwn: Money[];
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
  /** What the orders were placed for: products net of coupons, plus delivery, in dinars. The value sent to Meta. */
  orderValue: number;
  /** Of the orders still open, those not confirmed yet and not handed to a carrier or driver: waiting for the confirmation call. */
  toConfirm: number;
  /** Of the orders, those that repeat the same customer's order of the same product placed within the 24 hours before, not cancelled. */
  repeats: number;
  /** Of the orders, those Meta accepted a Purchase for, at whichever stage the store reports purchases. */
  sentToMeta: number;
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
  metaPurchaseValueOwn: [],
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
  orderValue: 0,
  toConfirm: 0,
  repeats: 0,
  sentToMeta: 0,
  collected: 0,
  goodsCost: 0,
  unknownCostUnits: 0,
  deliveryCost: 0,
  estimatedDeliveryCost: 0,
  unknownDeliveryCost: 0,
});

export function addMoney(list: Money[], currency: string, amount: number): void {
  if (amount === 0) return;
  const found = list.find((m) => m.currency === currency);
  if (found) found.amount += amount;
  else list.push({ currency, amount });
}

/** Adds one set of metrics into another (a campaign from its ads, the store from its campaigns). */
export function mergeMetrics(into: ReportMetrics, from: ReportMetrics): ReportMetrics {
  for (const key of Object.keys(into) as (keyof ReportMetrics)[]) {
    const value = from[key];
    if (typeof value === "number") (into[key] as number) += value;
  }
  for (const money of from.unratedSpend) addMoney(into.unratedSpend, money.currency, money.amount);
  for (const money of from.spendOwn) addMoney(into.spendOwn, money.currency, money.amount);
  for (const money of from.metaPurchaseValueOwn) addMoney(into.metaPurchaseValueOwn, money.currency, money.amount);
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
  /** Cash collected on delivered orders ÷ ad spend; null without spend in dinars. */
  roas: number | null;
  /** What the orders were placed for ÷ ad spend: the ROAS if every order were delivered. */
  orderedRoas: number | null;
  /** Meta's own: its purchase value ÷ spend, in the one currency of the row; null across currencies. */
  metaRoas: number | null;
}

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Meta's ROAS as Ads Manager shows it: purchase value ÷ spend, both in the account's currency; null, as Ads Manager's "—", without a purchase value, without spend, or across currencies. */
export function metaRoasOf(m: Pick<ReportMetrics, "spendOwn" | "metaPurchaseValueOwn">): number | null {
  const currencies = new Set([...m.spendOwn, ...m.metaPurchaseValueOwn].map((x) => x.currency));
  if (currencies.size !== 1 || m.spendOwn.length !== 1) return null;
  const spend = m.spendOwn[0]!.amount;
  const value = m.metaPurchaseValueOwn[0]?.amount ?? 0;
  return spend > 0 && value > 0 ? value / spend : null;
}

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
    roas: spend === null ? null : ratio(m.collected, spend),
    orderedRoas: spend === null ? null : ratio(m.orderValue, spend),
    metaRoas: metaRoasOf(m),
  };
}
