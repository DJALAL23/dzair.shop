import { describe, expect, it } from "vitest";
import { MATURE_SHARE, metaSays, noticesOf, periodDays, rowsAt, spendParts, verdictOf } from "./report-model";
import type { AdsReport, ReportMetrics, ReportPart, ReportRow } from "./types";

const metrics = (over: Partial<ReportMetrics> = {}): ReportMetrics => ({
  spendDzd: 0, unratedSpend: [], spendOwn: [], impressions: 0, linkClicks: 0, landingPageViews: 0, videoPlays: 0, video3sViews: 0, videoThruplays: 0,
  metaPurchases: 0, metaLeads: 0, metaMessaging: 0, orders: 0, confirmed: 0, cancelled: 0, shipped: 0, delivered: 0, returned: 0, deliveryCancelled: 0,
  inProgress: 0, collected: 0, goodsCost: 0, unknownCostUnits: 0, deliveryCost: 0, estimatedDeliveryCost: 0, unknownDeliveryCost: 0, ...over,
});
const part = (m: Partial<ReportMetrics> = {}, maturity: number | null = 1): ReportPart => ({
  metrics: metrics(m),
  derived: { spend: 0, contribution: 0, costPerOrder: null, costPerConfirmed: null, costPerDelivered: null, confirmationRate: null, deliveryRate: null, maturity, hookRate: null, holdRate: null, clickToOrder: null },
});
const row = (level: ReportRow["level"], id: string, campaignId: string, adsetId: string | null): ReportRow => ({ level, id, name: id, accountId: "a", campaignId, adsetId, effectiveStatus: null, thumbnailUrl: null, carriesAdId: null, ...part() });
const report = (over: Partial<AdsReport> = {}): AdsReport => ({
  period: { from: "2026-11-01", to: "2026-11-30" },
  totals: part(),
  campaigns: [row("campaign", "c1", "c1", null), row("campaign", "c2", "c2", null)],
  adsets: [row("adset", "s1", "c1", "s1"), row("adset", "s2", "c2", "s2")],
  ads: [row("ad", "a1", "c1", "s1"), row("ad", "a2", "c1", "s1"), row("ad", "a3", "c2", "s2")],
  ordersFromUnknownAds: part(),
  spendWithoutOrders: { ...part(), ads: 0, adsWithoutTemplate: 0 },
  accounts: [],
  wilayas: [],
  tracking: { activeAdsWithoutTemplate: { count: 0, names: [] }, adOrdersWithoutAdId: 0, accountsWithErrors: 0 },
  ...over,
});

describe("periodDays", () => {
  it("counts today in, and gives last month whole", () => {
    expect(periodDays("7d", "2026-11-15")).toEqual({ from: "2026-11-09", to: "2026-11-15" });
    expect(periodDays("30d", "2026-11-15")).toEqual({ from: "2026-10-17", to: "2026-11-15" });
    expect(periodDays("this_month", "2026-11-15")).toEqual({ from: "2026-11-01", to: "2026-11-15" });
    expect(periodDays("last_month", "2026-11-15")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(periodDays("last_month", "2026-03-01")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodDays("last_month", "2026-01-10")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
});

describe("rowsAt", () => {
  it("shows a level, inside the campaign or ad set opened", () => {
    expect(rowsAt(report(), "campaign", {}).map((r) => r.id)).toEqual(["c1", "c2"]);
    expect(rowsAt(report(), "adset", { campaignId: "c1" }).map((r) => r.id)).toEqual(["s1"]);
    expect(rowsAt(report(), "ad", { campaignId: "c1", adsetId: "s1" }).map((r) => r.id)).toEqual(["a1", "a2"]);
    expect(rowsAt(report(), "ad", {}).map((r) => r.id)).toEqual(["a1", "a2", "a3"]);
  });
});

describe("noticesOf", () => {
  it("says nothing when nothing is missing", () => {
    expect(noticesOf(report())).toEqual([]);
  });

  it("names every gap, in the order the merchant should fix them", () => {
    const notices = noticesOf(
      report({
        totals: part({ unratedSpend: [{ currency: "USD", amount: 3 }], estimatedDeliveryCost: 600, unknownDeliveryCost: 2, unknownCostUnits: 1 }, 0.5),
        spendWithoutOrders: { ...part({ spendDzd: 2_000 }), ads: 3, adsWithoutTemplate: 1 },
        ordersFromUnknownAds: part({ orders: 4 }),
      }),
    );
    expect(notices).toEqual([
      { kind: "unrated", currencies: ["USD"] },
      { kind: "without_orders", ads: 3, withoutTemplate: 1, spend: { spendDzd: 2_000, unratedSpend: [] } },
      { kind: "unknown_ads", orders: 4 },
      { kind: "estimated_delivery", amount: 600 },
      { kind: "unknown_delivery", parcels: 2 },
      { kind: "unknown_cost", units: 1 },
      { kind: "maturing", share: 0.5 },
    ]);
  });

  it("calls a period mature from 80 % of its orders finished", () => {
    expect(noticesOf(report({ totals: part({}, MATURE_SHARE) }))).toEqual([]);
    expect(noticesOf(report({ totals: part({}, MATURE_SHARE - 0.01) }))).toEqual([{ kind: "maturing", share: MATURE_SHARE - 0.01 }]);
    expect(noticesOf(report({ totals: part({}, null) }))).toEqual([]);
  });
});

describe("metaSays", () => {
  it("shows purchases first, then leads, then conversations", () => {
    expect(metaSays({ metrics: { metaPurchases: 2, metaLeads: 9, metaMessaging: 1 } })).toEqual({ kind: "purchases", count: 2 });
    expect(metaSays({ metrics: { metaPurchases: 0, metaLeads: 9, metaMessaging: 1 } })).toEqual({ kind: "leads", count: 9 });
    expect(metaSays({ metrics: { metaPurchases: 0, metaLeads: 0, metaMessaging: 1 } })).toEqual({ kind: "messaging", count: 1 });
    expect(metaSays({ metrics: { metaPurchases: 0, metaLeads: 0, metaMessaging: 0 } })).toBeNull();
  });
});

describe("spendParts", () => {
  it("shows dinars, and what has no rate in its own currency", () => {
    expect(spendParts({ spendDzd: 1_784, unratedSpend: [] })).toEqual({ dinars: 1_784, foreign: [] });
    expect(spendParts({ spendDzd: 1_784, unratedSpend: [{ currency: "USD", amount: 12.4 }] })).toEqual({ dinars: 1_784, foreign: [{ currency: "USD", amount: 12.4 }] });
    expect(spendParts({ spendDzd: 0, unratedSpend: [{ currency: "USD", amount: 12.4 }] })).toEqual({ dinars: null, foreign: [{ currency: "USD", amount: 12.4 }] });
    expect(spendParts({ spendDzd: 0, unratedSpend: [] })).toEqual({ dinars: 0, foreign: [] });
  });
});

describe("verdictOf", () => {
  const v = (spend: number | null, adOrders: number, costPerAdOrder: number | null, breakEven: number | null) => verdictOf({ spend, adOrders, costPerAdOrder, breakEven });
  it("compares the ads' cost per order with what the product can afford", () => {
    expect(v(23_100, 20, 1_155, 1_155)).toBe("under");
    expect(v(23_100, 20, 1_155, 1_154.99)).toBe("over");
    expect(v(1_000, 2, 500, -900)).toBe("over");
  });

  it("says why there is no comparison", () => {
    expect(v(null, 3, null, 900)).toBe("unrated");
    expect(v(0, 0, null, 900)).toBe("no_spend");
    expect(v(2_000, 0, null, 900)).toBe("no_orders");
    expect(v(2_000, 0, null, null)).toBe("no_orders");
    expect(v(2_000, 4, 500, null)).toBe("too_early");
  });
});
