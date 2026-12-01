/**
 * How the ads report page reads its numbers: the periods it offers, which
 * rows a level shows, and what the merchant is told is missing. Pure.
 */

import { addDays } from "../../../../cod-shared/time/store-day";
import { derive, emptyMetrics, mergeMetrics, type ReportMetrics as SharedMetrics } from "../../../../cod-shared/marketing/metrics";
import type { AdsReport, ProductRow, ReportMetrics, ReportPart, ReportRow } from "./types";

export const PERIODS = ["7d", "30d", "90d", "this_month", "last_month", "12m"] as const;
export type PeriodKey = (typeof PERIODS)[number];

/** A period's first and last store day, today counting. */
export function periodDays(key: PeriodKey, today: string): { from: string; to: string } {
  if (key === "7d") return { from: addDays(today, -6), to: today };
  if (key === "30d") return { from: addDays(today, -29), to: today };
  if (key === "90d") return { from: addDays(today, -89), to: today };
  if (key === "12m") return { from: addDays(today, -364), to: today };
  const monthStart = `${today.slice(0, 7)}-01`;
  if (key === "this_month") return { from: monthStart, to: today };
  const lastEnd = addDays(monthStart, -1);
  return { from: `${lastEnd.slice(0, 7)}-01`, to: lastEnd };
}

export type Level = "campaign" | "adset" | "ad";

/** The rows a level shows, inside the campaign or ad set chosen. */
export function rowsAt(report: AdsReport, level: Level, within: { campaignId?: string; adsetId?: string }): ReportRow[] {
  const rows = level === "campaign" ? report.campaigns : level === "adset" ? report.adsets : report.ads;
  return rows.filter((row) => (!within.campaignId || row.campaignId === within.campaignId) && (!within.adsetId || row.adsetId === within.adsetId));
}

/** Below this share of finished orders, the period's results are still maturing. */
export const MATURE_SHARE = 0.8;

export type HealthItem =
  | { kind: "unrated"; currencies: string[] }
  | { kind: "untemplated"; count: number; names: string[] }
  | { kind: "ad_orders_without_ad"; count: number }
  | { kind: "sync_errors"; count: number }
  | { kind: "unknown_cost"; units: number }
  | { kind: "without_orders"; ads: number; spend: { spendDzd: number; unratedSpend: { currency: string; amount: number }[] } }
  | { kind: "unknown_ads"; orders: number }
  | { kind: "unfollowed_orders"; orders: number }
  | { kind: "at_meta_price"; names: string[] }
  | { kind: "repeat_orders"; orders: number; sent: number }
  | { kind: "estimated_delivery"; amount: number }
  | { kind: "unknown_delivery"; parcels: number }
  | { kind: "maturing"; share: number };

export type HealthCheck = "rates" | "templates" | "ad_orders" | "sync";

/**
 * What keeps the report from being whole: what to fix (it changes the
 * numbers), what is good to know, and the checks that passed.
 */
export function healthOf(report: AdsReport): { fix: HealthItem[]; know: HealthItem[]; ok: HealthCheck[] } {
  const m = report.totals.metrics;
  const { activeAdsWithoutTemplate: untemplated, adOrdersWithoutAdId, accountsWithErrors } = report.tracking;
  const fix: HealthItem[] = [];
  const know: HealthItem[] = [];
  const ok: HealthCheck[] = [];
  if (m.unratedSpend.length > 0) fix.push({ kind: "unrated", currencies: m.unratedSpend.map((x) => x.currency) });
  else ok.push("rates");
  if (untemplated.count > 0) fix.push({ kind: "untemplated", count: untemplated.count, names: untemplated.names });
  else ok.push("templates");
  if (adOrdersWithoutAdId > 0) fix.push({ kind: "ad_orders_without_ad", count: adOrdersWithoutAdId });
  else ok.push("ad_orders");
  if (accountsWithErrors > 0) fix.push({ kind: "sync_errors", count: accountsWithErrors });
  else ok.push("sync");
  if (m.unknownCostUnits > 0) fix.push({ kind: "unknown_cost", units: m.unknownCostUnits });
  const without = report.spendWithoutOrders;
  if (without.ads > 0) know.push({ kind: "without_orders", ads: without.ads, spend: { spendDzd: without.metrics.spendDzd, unratedSpend: without.metrics.unratedSpend } });
  if (report.ordersFromUnknownAds.metrics.orders > 0) know.push({ kind: "unknown_ads", orders: report.ordersFromUnknownAds.metrics.orders });
  const unfollowed = report.tracking.ordersFromUnfollowedAccounts ?? 0;
  if (unfollowed > 0) know.push({ kind: "unfollowed_orders", orders: unfollowed });
  const atMetaPrice = report.tracking.accountsAtMetaPrice ?? [];
  if (atMetaPrice.length > 0) know.push({ kind: "at_meta_price", names: atMetaPrice });
  const repeats = report.tracking.repeatOrders ?? 0;
  if (repeats > 0) know.push({ kind: "repeat_orders", orders: repeats, sent: report.tracking.repeatOrdersSent ?? 0 });
  if (m.estimatedDeliveryCost > 0) know.push({ kind: "estimated_delivery", amount: m.estimatedDeliveryCost });
  if (m.unknownDeliveryCost > 0) know.push({ kind: "unknown_delivery", parcels: m.unknownDeliveryCost });
  const maturity = report.totals.derived.maturity;
  if (maturity !== null && maturity < MATURE_SHARE) know.push({ kind: "maturing", share: maturity });
  return { fix, know, ok };
}

/** The rows shown, added up as the server adds them: the table's total line. */
export function totalsOf(rows: ReportPart[]): ReportPart {
  const metrics = rows.reduce((sum, row) => mergeMetrics(sum, row.metrics as SharedMetrics), emptyMetrics()) as ReportPart["metrics"];
  return { metrics, derived: derive(metrics as SharedMetrics) };
}

/** When the followed accounts were last brought up to date: the oldest of their latest syncs, so "updated" is true of all. */
export function lastSyncedAt(report: Pick<AdsReport, "accounts">): string | null {
  const followed = report.accounts.filter((a) => a.followed);
  if (followed.length === 0) return null;
  let oldest: string | null = null;
  for (const account of followed) {
    if (!account.recentSyncedAt) return null;
    if (oldest === null || account.recentSyncedAt < oldest) oldest = account.recentSyncedAt;
  }
  return oldest;
}

/** A cost per unit (spend ÷ clicks, spend ÷ results); null without spend in dinars or without units. */
export const perUnit = (spend: number | null, units: number): number | null => (spend === null || units <= 0 ? null : spend / units);

/**
 * The report's columns, in the order a COD ad is judged, grouped: what Meta
 * charged and the clicks it bought, the orders they became and how far those
 * got, the money left, and last Meta's own count to check against Ads
 * Manager. Each cell is one number with what explains it beneath it (a rate,
 * a cost, a count), so one table answers what three views used to.
 */
export const COLUMN_GROUPS = {
  meta: ["spend", "link_clicks"],
  orders: ["orders", "cost_per_order", "confirmed", "delivered"],
  money: ["cost_per_delivered", "roas", "contribution"],
  meta_count: ["meta_results"],
} as const;
export type ColumnGroup = keyof typeof COLUMN_GROUPS;
export type ColumnKey = (typeof COLUMN_GROUPS)[ColumnGroup][number];
export const COLUMNS = Object.values(COLUMN_GROUPS).flat() as ColumnKey[];
export const groupOf = (key: ColumnKey): ColumnGroup => (Object.keys(COLUMN_GROUPS) as ColumnGroup[]).find((group) => (COLUMN_GROUPS[group] as readonly ColumnKey[]).includes(key))!;

/** Meta's results of a row in the account's own currency: what one cost there, as Ads Manager shows; null over several currencies or without results. */
export function metaCostPerResult(part: ReportPart & { resultKind?: ResultKind | null }): { amount: number; currency: string } | null {
  const said = metaSays(part, part.resultKind);
  const [own] = part.metrics.spendOwn;
  if (!said || said.count <= 0 || !own || part.metrics.spendOwn.length !== 1) return null;
  return { amount: own.amount / said.count, currency: own.currency };
}

/**
 * What a column sorts a row by. A rate or a result that cannot be read yet
 * (no spend in dinars, nothing delivered) is null and sorts last whichever
 * the direction.
 */
export function sortValue(key: ColumnKey, part: ReportPart & { resultKind?: ResultKind | null }): number | null {
  const { metrics: m, derived: d } = part;
  switch (key) {
    case "spend":
      return d.spend;
    case "link_clicks":
      return m.linkClicks;
    case "orders":
      return m.orders;
    case "cost_per_order":
      return d.costPerOrder;
    case "confirmed":
      return m.confirmed;
    case "delivered":
      return m.delivered;
    case "cost_per_delivered":
      return d.costPerDelivered;
    case "roas":
      return resultPending(m) ? null : d.roas;
    case "contribution":
      return resultPending(m) ? null : d.contribution;
    case "meta_results":
      return metaSays(part, part.resultKind)?.count ?? null;
  }
}

/** Rows ordered by a column; rows without a value last, ties by name. */
export function sortRows<R extends ReportPart & { name?: string | null; resultKind?: ResultKind | null }>(rows: readonly R[], key: ColumnKey, direction: "asc" | "desc"): R[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = sortValue(key, a);
    const y = sortValue(key, b);
    if (x === null || y === null) return x === y ? (a.name ?? "").localeCompare(b.name ?? "") : x === null ? 1 : -1;
    return x === y ? (a.name ?? "").localeCompare(b.name ?? "") : (x - y) * sign;
  });
}

export type ResultKind = "purchases" | "leads" | "messaging";

/** One result kind when every row agrees, else null. */
export const commonKind = (kinds: (ResultKind | null)[]): ResultKind | null => {
  const set = new Set(kinds);
  return set.size === 1 ? [...set][0]! : null;
};

/**
 * Meta's own count for a row. With the result its campaign aims at (a sales
 * campaign: purchases), that count, even 0, as Ads Manager's Results column;
 * without one, purchases when it has any, else leads, else conversations.
 */
export function metaSays(row: { metrics: { metaPurchases: number; metaLeads: number; metaMessaging: number } }, kind?: ResultKind | null): { kind: ResultKind; count: number } | null {
  const { metaPurchases, metaLeads, metaMessaging } = row.metrics;
  if (kind) return { kind, count: kind === "purchases" ? metaPurchases : kind === "leads" ? metaLeads : metaMessaging };
  if (metaPurchases > 0) return { kind: "purchases", count: metaPurchases };
  if (metaLeads > 0) return { kind: "leads", count: metaLeads };
  if (metaMessaging > 0) return { kind: "messaging", count: metaMessaging };
  return null;
}

/**
 * One ad account's money as the merchant checks it against Meta: what Meta
 * charged in the account's currency, what one unit of it really cost in
 * dinars, and the dinars counted. `perUnit` null when part of the spend has
 * no rate.
 */
export function accountMoney(metrics: { spendOwn: { currency: string; amount: number }[]; spendDzd: number; unratedSpend: { currency: string; amount: number }[] }, currency: string): { charged: number; perUnit: number | null; dinars: number | null } {
  const charged = metrics.spendOwn.find((m) => m.currency === currency)?.amount ?? 0;
  const rated = metrics.unratedSpend.length === 0;
  return { charged, perUnit: rated && charged > 0 ? metrics.spendDzd / charged : null, dinars: rated ? metrics.spendDzd : null };
}

export const STAGES = ["to_confirm", "to_ship", "in_delivery", "delivered", "returned", "cancelled"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * Where the orders are now, each in exactly one stage, in the order a COD
 * order moves: waiting for the call, confirmed and waiting to ship, with the
 * carrier, then delivered, returned or cancelled (before or after handoff).
 * The stages add up to the orders.
 */
export function orderStages(m: Pick<ReportMetrics, "orders" | "toConfirm" | "inProgress" | "shipped" | "delivered" | "returned" | "deliveryCancelled" | "cancelled">): Record<Stage, number> {
  const inDelivery = Math.max(0, m.shipped - m.delivered - m.returned - m.deliveryCancelled);
  return {
    to_confirm: m.toConfirm ?? 0,
    to_ship: Math.max(0, m.inProgress - inDelivery - (m.toConfirm ?? 0)),
    in_delivery: inDelivery,
    delivered: m.delivered,
    returned: m.returned,
    cancelled: m.cancelled + m.deliveryCancelled,
  };
}

/** Whether what is left after ads cannot be read yet: no parcel has ended and orders are still open. A row whose orders were all cancelled shows its loss. */
export const resultPending = (m: Pick<ReportMetrics, "delivered" | "returned" | "inProgress">): boolean => m.delivered + m.returned === 0 && m.inProgress > 0;

/** Spend as the merchant reads it: dinars, plus what is in a currency without a rate, in that currency. */
export function spendParts(metrics: { spendDzd: number; unratedSpend: { currency: string; amount: number }[] }): { dinars: number | null; foreign: { currency: string; amount: number }[] } {
  const foreign = metrics.unratedSpend.filter((m) => m.amount > 0);
  return { dinars: metrics.spendDzd > 0 || foreign.length === 0 ? metrics.spendDzd : null, foreign };
}

export type Verdict = "under" | "over" | "no_orders" | "too_early" | "unrated" | "no_spend";

/** Whether a product's ads pay less per order than the product can afford. */
export function verdictOf(row: Pick<ProductRow, "spend" | "adOrders" | "costPerAdOrder" | "breakEven">): Verdict {
  if (row.spend === null) return "unrated";
  if (row.spend === 0) return "no_spend";
  if (row.adOrders === 0) return "no_orders";
  if (row.breakEven === null || row.costPerAdOrder === null) return "too_early";
  return row.costPerAdOrder <= row.breakEven ? "under" : "over";
}

/** What Meta charged, when it differs from what the spend really cost: shown under the ad spend, never added. */
export function metaCharged(metrics: { spendOwn: { currency: string; amount: number }[]; spendDzd: number; unratedSpend: { currency: string; amount: number }[] }): { currency: string; amount: number }[] | null {
  if (metrics.spendOwn.length === 0 || metrics.unratedSpend.length > 0) return null;
  const [only] = metrics.spendOwn;
  if (metrics.spendOwn.length === 1 && only!.currency === "DZD" && Math.abs(only!.amount - metrics.spendDzd) < 0.5) return null;
  return metrics.spendOwn;
}

/** Link clicks per impression; null before an impression. */
export function clickRate(metrics: { linkClicks: number; impressions: number }): number | null {
  return metrics.impressions > 0 ? metrics.linkClicks / metrics.impressions : null;
}

/** How much of the spend Meta split by creative: the share, and whether that is all of it (to Meta's rounding); null with no spend. */
export function splitCoverage(part: { splitDzd: number; totalDzd: number }): { share: number; whole: boolean } | null {
  if (part.totalDzd <= 0) return null;
  const share = Math.min(1, part.splitDzd / part.totalDzd);
  return { share, whole: share >= 0.995 };
}

/** Each row's part of the rows' spend; null with no spend. */
export function spendShare(row: { metrics: { spendDzd: number } }, total: number): number | null {
  return total > 0 ? row.metrics.spendDzd / total : null;
}

/** A video's or image's library name as a person reads it: no file extension, no underscores. */
export function readableName(name: string): string {
  const words = name.replace(/\.(mp4|mov|m4v|webm|avi|mkv|jpe?g|png|gif|webp|heic)$/i, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  return words || name;
}

/** An ad text on one line: its line breaks and blank lines become single spaces, for a preview. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
