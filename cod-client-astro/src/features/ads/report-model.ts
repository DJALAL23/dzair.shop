/**
 * How the ads report page reads its numbers: the periods it offers, which
 * rows a level shows, and what the merchant is told is missing. Pure.
 */

import { addDays } from "../../../../cod-shared/time/store-day";
import type { AdsReport, ProductRow, ReportRow } from "./types";

export const PERIODS = ["7d", "30d", "this_month", "last_month"] as const;
export type PeriodKey = (typeof PERIODS)[number];

/** A period's first and last store day, today counting. */
export function periodDays(key: PeriodKey, today: string): { from: string; to: string } {
  if (key === "7d") return { from: addDays(today, -6), to: today };
  if (key === "30d") return { from: addDays(today, -29), to: today };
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

export type Notice =
  | { kind: "unrated"; currencies: string[] }
  | { kind: "without_orders"; ads: number; withoutTemplate: number; spend: { spendDzd: number; unratedSpend: { currency: string; amount: number }[] } }
  | { kind: "unknown_ads"; orders: number }
  | { kind: "estimated_delivery"; amount: number }
  | { kind: "unknown_delivery"; parcels: number }
  | { kind: "unknown_cost"; units: number }
  | { kind: "maturing"; share: number };

/** What the merchant is told before the numbers: each thing missing or not final, with its size. */
export function noticesOf(report: AdsReport): Notice[] {
  const m = report.totals.metrics;
  const notices: Notice[] = [];
  if (m.unratedSpend.length > 0) notices.push({ kind: "unrated", currencies: m.unratedSpend.map((x) => x.currency) });
  const without = report.spendWithoutOrders;
  if (without.ads > 0) notices.push({ kind: "without_orders", ads: without.ads, withoutTemplate: without.adsWithoutTemplate, spend: { spendDzd: without.metrics.spendDzd, unratedSpend: without.metrics.unratedSpend } });
  if (report.ordersFromUnknownAds.metrics.orders > 0) notices.push({ kind: "unknown_ads", orders: report.ordersFromUnknownAds.metrics.orders });
  if (m.estimatedDeliveryCost > 0) notices.push({ kind: "estimated_delivery", amount: m.estimatedDeliveryCost });
  if (m.unknownDeliveryCost > 0) notices.push({ kind: "unknown_delivery", parcels: m.unknownDeliveryCost });
  if (m.unknownCostUnits > 0) notices.push({ kind: "unknown_cost", units: m.unknownCostUnits });
  const maturity = report.totals.derived.maturity;
  if (maturity !== null && maturity < MATURE_SHARE) notices.push({ kind: "maturing", share: maturity });
  return notices;
}

/** Meta's own count for a row: purchases when it has any, else leads, else conversations started. */
export function metaSays(row: { metrics: { metaPurchases: number; metaLeads: number; metaMessaging: number } }): { kind: "purchases" | "leads" | "messaging"; count: number } | null {
  const { metaPurchases, metaLeads, metaMessaging } = row.metrics;
  if (metaPurchases > 0) return { kind: "purchases", count: metaPurchases };
  if (metaLeads > 0) return { kind: "leads", count: metaLeads };
  if (metaMessaging > 0) return { kind: "messaging", count: metaMessaging };
  return null;
}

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
