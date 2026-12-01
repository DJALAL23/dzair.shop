import { describe, expect, it } from "vitest";
import { accountMoney, COLUMN_GROUPS, COLUMNS, groupOf, sortRows, sortValue, orderStages, resultPending, clickRate, splitCoverage, spendShare, healthOf, lastSyncedAt, MATURE_SHARE, metaCharged, metaSays, perUnit, periodDays, rowsAt, spendParts, totalsOf, verdictOf, oneLine, readableName } from "./report-model";
import type { AdsReport, ReportMetrics, ReportPart, ReportRow } from "./types";

const metrics = (over: Partial<ReportMetrics> = {}): ReportMetrics => ({
  spendDzd: 0, unratedSpend: [], spendOwn: [], impressions: 0, linkClicks: 0, landingPageViews: 0, videoPlays: 0, video3sViews: 0, videoThruplays: 0,
  metaPurchases: 0, metaPurchaseValueOwn: [], metaLeads: 0, metaMessaging: 0, orders: 0, confirmed: 0, cancelled: 0, shipped: 0, delivered: 0, returned: 0, deliveryCancelled: 0,
  inProgress: 0, orderValue: 0, toConfirm: 0, repeats: 0, sentToMeta: 0, collected: 0, goodsCost: 0, unknownCostUnits: 0, deliveryCost: 0, estimatedDeliveryCost: 0, unknownDeliveryCost: 0, ...over,
});
const part = (m: Partial<ReportMetrics> = {}, maturity: number | null = 1): ReportPart => ({
  metrics: metrics(m),
  derived: { spend: 0, contribution: 0, costPerOrder: null, costPerConfirmed: null, costPerDelivered: null, confirmationRate: null, deliveryRate: null, maturity, hookRate: null, holdRate: null, clickToOrder: null, roas: null, orderedRoas: null, metaRoas: null },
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
    expect(periodDays("90d", "2026-11-15")).toEqual({ from: "2026-08-18", to: "2026-11-15" });
    expect(periodDays("12m", "2026-11-15")).toEqual({ from: "2025-11-16", to: "2026-11-15" });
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

describe("healthOf", () => {
  it("passes every check when nothing is missing", () => {
    expect(healthOf(report())).toEqual({ fix: [], know: [], ok: ["rates", "templates", "ad_orders", "sync"] });
  });

  it("puts what changes the numbers to fix, and the rest to know, in the order to act on them", () => {
    const health = healthOf(
      report({
        totals: part({ unratedSpend: [{ currency: "USD", amount: 3 }], estimatedDeliveryCost: 600, unknownDeliveryCost: 2, unknownCostUnits: 1 }, 0.5),
        spendWithoutOrders: { ...part({ spendDzd: 2_000 }), ads: 3, adsWithoutTemplate: 1 },
        ordersFromUnknownAds: part({ orders: 4 }),
        tracking: { activeAdsWithoutTemplate: { count: 2, names: ["Robe", "Sac"] }, adOrdersWithoutAdId: 5, accountsWithErrors: 1, ordersFromUnfollowedAccounts: 2, accountsAtMetaPrice: ["amina-dz"], repeatOrders: 1, repeatOrdersSent: 1 },
      }),
    );
    expect(health.fix).toEqual([
      { kind: "unrated", currencies: ["USD"] },
      { kind: "untemplated", count: 2, names: ["Robe", "Sac"] },
      { kind: "ad_orders_without_ad", count: 5 },
      { kind: "sync_errors", count: 1 },
      { kind: "unknown_cost", units: 1 },
    ]);
    expect(health.know).toEqual([
      { kind: "without_orders", ads: 3, spend: { spendDzd: 2_000, unratedSpend: [] } },
      { kind: "unknown_ads", orders: 4 },
      { kind: "unfollowed_orders", orders: 2 },
      { kind: "at_meta_price", names: ["amina-dz"] },
      { kind: "repeat_orders", orders: 1, sent: 1 },
      { kind: "estimated_delivery", amount: 600 },
      { kind: "unknown_delivery", parcels: 2 },
      { kind: "maturing", share: 0.5 },
    ]);
    expect(health.ok).toEqual([]);
  });

  it("calls a period mature from 80 % of its orders finished", () => {
    expect(healthOf(report({ totals: part({}, MATURE_SHARE) })).know).toEqual([]);
    expect(healthOf(report({ totals: part({}, MATURE_SHARE - 0.01) })).know).toEqual([{ kind: "maturing", share: MATURE_SHARE - 0.01 }]);
    expect(healthOf(report({ totals: part({}, null) })).know).toEqual([]);
  });
});

describe("totalsOf", () => {
  it("adds the rows shown, and reads the figures from the sums", () => {
    const total = totalsOf([part({ spendDzd: 1_000, orders: 4, delivered: 2, returned: 0, collected: 9_000, goodsCost: 3_000, deliveryCost: 1_000 }), part({ spendDzd: 500, orders: 1, delivered: 0, returned: 1, deliveryCost: 300 })]);
    expect(total.metrics).toMatchObject({ spendDzd: 1_500, orders: 5, delivered: 2, returned: 1, collected: 9_000, deliveryCost: 1_300 });
    expect(total.derived).toMatchObject({ spend: 1_500, costPerOrder: 300, costPerDelivered: 750, contribution: 9_000 - 3_000 - 1_300 - 1_500 });
    expect(totalsOf([part({ unratedSpend: [{ currency: "USD", amount: 2 }] }), part({ unratedSpend: [{ currency: "USD", amount: 3 }] })]).metrics.unratedSpend).toEqual([{ currency: "USD", amount: 5 }]);
    expect(totalsOf([]).derived.spend).toBe(0);
  });
});

describe("lastSyncedAt", () => {
  const account = (followed: boolean, recentSyncedAt: string | null) => ({ accountId: "a", name: "a", currency: "USD", timezoneName: "Africa/Algiers", followed, recentSyncedAt });
  it("is the oldest latest sync of the followed accounts", () => {
    expect(lastSyncedAt({ accounts: [account(true, "2026-11-16T10:00:00Z"), account(true, "2026-11-16T09:00:00Z"), account(false, null)] })).toBe("2026-11-16T09:00:00Z");
  });
  it("says nothing while a followed account was never synced, or none is followed", () => {
    expect(lastSyncedAt({ accounts: [account(true, "2026-11-16T10:00:00Z"), account(true, null)] })).toBeNull();
    expect(lastSyncedAt({ accounts: [account(false, "2026-11-16T10:00:00Z")] })).toBeNull();
  });
});

describe("perUnit", () => {
  it("divides spend by units, never by zero, never without dinars", () => {
    expect(perUnit(1_000, 40)).toBe(25);
    expect(perUnit(1_000, 0)).toBeNull();
    expect(perUnit(null, 40)).toBeNull();
  });
});

describe("metaSays", () => {
  it("shows purchases first, then leads, then conversations", () => {
    expect(metaSays({ metrics: { metaPurchases: 2, metaLeads: 9, metaMessaging: 1 } })).toEqual({ kind: "purchases", count: 2 });
    expect(metaSays({ metrics: { metaPurchases: 0, metaLeads: 9, metaMessaging: 1 } })).toEqual({ kind: "leads", count: 9 });
    expect(metaSays({ metrics: { metaPurchases: 0, metaLeads: 0, metaMessaging: 1 } })).toEqual({ kind: "messaging", count: 1 });
    expect(metaSays({ metrics: { metaPurchases: 0, metaLeads: 0, metaMessaging: 0 } })).toBeNull();
    // A sales campaign's result is purchases, even none: a stray conversation is never its result.
    expect(metaSays({ metrics: { metaPurchases: 0, metaLeads: 0, metaMessaging: 1 } }, "purchases")).toEqual({ kind: "purchases", count: 0 });
    expect(metaSays({ metrics: { metaPurchases: 3, metaLeads: 9, metaMessaging: 1 } }, "leads")).toEqual({ kind: "leads", count: 9 });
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

describe("metaCharged", () => {
  it("shows what Meta charged only when it differs from what the spend really cost", () => {
    expect(metaCharged({ spendOwn: [{ currency: "DZD", amount: 1_000 }], spendDzd: 1_873.2, unratedSpend: [] })).toEqual([{ currency: "DZD", amount: 1_000 }]);
    expect(metaCharged({ spendOwn: [{ currency: "DZD", amount: 1_000 }], spendDzd: 1_000, unratedSpend: [] })).toBeNull();
    expect(metaCharged({ spendOwn: [{ currency: "USD", amount: 20 }], spendDzd: 5_600, unratedSpend: [] })).toEqual([{ currency: "USD", amount: 20 }]);
    expect(metaCharged({ spendOwn: [{ currency: "EUR", amount: 2 }], spendDzd: 0, unratedSpend: [{ currency: "EUR", amount: 2 }] })).toBeNull();
    expect(metaCharged({ spendOwn: [], spendDzd: 0, unratedSpend: [] })).toBeNull();
  });
});

describe("creatives and placements", () => {
  it("reads the click rate, never dividing by no impression", () => {
    expect(clickRate({ linkClicks: 514, impressions: 9_521 })).toBeCloseTo(0.054, 3);
    expect(clickRate({ linkClicks: 10, impressions: 500 })).toBe(0.02);
    expect(clickRate({ linkClicks: 0, impressions: 0 })).toBeNull();
  });

  it("says how much Meta split, whole from 99.5 %", () => {
    expect(splitCoverage({ splitDzd: 34.6, totalDzd: 66.32 })).toEqual({ share: 34.6 / 66.32, whole: false });
    expect(splitCoverage({ splitDzd: 995, totalDzd: 1_000 })).toEqual({ share: 0.995, whole: true });
    expect(splitCoverage({ splitDzd: 950, totalDzd: 1_000 })).toEqual({ share: 0.95, whole: false });
    expect(splitCoverage({ splitDzd: 1_000.01, totalDzd: 1_000 })).toEqual({ share: 1, whole: true });
    expect(splitCoverage({ splitDzd: 0, totalDzd: 0 })).toBeNull();
  });

  it("gives each row its part of the spend", () => {
    expect(spendShare({ metrics: { spendDzd: 250 } }, 1_000)).toBe(0.25);
    expect(spendShare({ metrics: { spendDzd: 0 } }, 0)).toBeNull();
  });
});

describe("readableName and oneLine", () => {
  it("drops a file's extension and underscores, and keeps a name with nothing else", () => {
    expect(readableName("Once your baby can stand.mp4")).toBe("Once your baby can stand");
    expect(readableName("beverly_bath_support__arabic.PNG")).toBe("beverly bath support arabic");
    expect(readableName("listing.png_105")).toBe("listing.png 105");
    expect(readableName(".mp4")).toBe(".mp4");
  });

  it("puts a text with line breaks on one line", () => {
    expect(oneLine("Le bain…  ❤️\n\nEntre les positions,\n✨ Bras doux ")).toBe("Le bain… ❤️ Entre les positions, ✨ Bras doux");
  });
});

describe("accountMoney", () => {
  it("sets what Meta charged in the account's currency beside what one unit really cost in dinars", () => {
    expect(accountMoney({ spendOwn: [{ currency: "EUR", amount: 14.08 }], spendDzd: 3_942.4, unratedSpend: [] }, "EUR")).toEqual({ charged: 14.08, perUnit: 280, dinars: 3_942.4 });
    const dzd = accountMoney({ spendOwn: [{ currency: "DZD", amount: 2_429.52 }], spendDzd: 4_550.98, unratedSpend: [] }, "DZD");
    expect(dzd.perUnit).toBeCloseTo(1.8732, 4);
  });

  it("gives no rate nor dinars when part of the spend has none, and no rate before any spend", () => {
    expect(accountMoney({ spendOwn: [{ currency: "USD", amount: 10 }], spendDzd: 0, unratedSpend: [{ currency: "USD", amount: 10 }] }, "USD")).toEqual({ charged: 10, perUnit: null, dinars: null });
    expect(accountMoney({ spendOwn: [], spendDzd: 0, unratedSpend: [] }, "EUR")).toEqual({ charged: 0, perUnit: null, dinars: 0 });
  });
});

describe("orderStages", () => {
  it("puts every order in one stage, adding up to the orders", () => {
    const m = metrics({ orders: 10, toConfirm: 3, inProgress: 5, shipped: 5, delivered: 2, returned: 1, deliveryCancelled: 1, cancelled: 1 });
    expect(orderStages(m)).toEqual({ to_confirm: 3, to_ship: 1, in_delivery: 1, delivered: 2, returned: 1, cancelled: 2 });
    expect(Object.values(orderStages(m)).reduce((a, b) => a + b, 0)).toBe(10);
  });
});

describe("resultPending", () => {
  it("waits while no parcel ended and orders are open, never for orders all cancelled", () => {
    expect(resultPending(metrics({ inProgress: 3 }))).toBe(true);
    expect(resultPending(metrics({ inProgress: 3, delivered: 1 }))).toBe(false);
    expect(resultPending(metrics({ inProgress: 3, returned: 1 }))).toBe(false);
    expect(resultPending(metrics({ inProgress: 0, cancelled: 4 }))).toBe(false);
  });
});

describe("the money is never rounded before it is added", () => {
  it("adds each day's exact dinars: 10.63 € and 3.45 € at 280 DA are 3,942.40 DA, not 2,976 + 966", () => {
    const total = totalsOf([part({ spendDzd: 10.63 * 280 }), part({ spendDzd: 3.45 * 280 })]);
    expect(total.derived.spend).toBe(3_942.4);
    expect(totalsOf(Array.from({ length: 3 }, () => part({ spendDzd: 0.4 }))).derived.spend).toBe(1.2);
  });
});

describe("columns", () => {
  it("each column sits in one group, in the order the groups read", () => {
    expect(COLUMNS).toEqual(Object.values(COLUMN_GROUPS).flat());
    expect(groupOf("spend")).toBe("meta");
    expect(groupOf("confirmed")).toBe("orders");
    expect(groupOf("contribution")).toBe("money");
    expect(groupOf("meta_results")).toBe("meta_count");
  });
});

describe("sortRows", () => {
  const row = (name: string, m: Partial<ReportMetrics>, d: Partial<ReportPart["derived"]> = {}) => {
    const base = part(m);
    return { ...base, name, derived: { ...base.derived, ...d } };
  };
  const rows = [row("B", { orders: 3 }, { spend: 500, costPerOrder: 166 }), row("A", { orders: 3 }, { spend: 900, costPerOrder: 300 }), row("C", { orders: 0 }, { spend: null, costPerOrder: null })];

  it("sorts by the column, either way, the same values by name", () => {
    expect(sortRows(rows, "spend", "desc").map((r) => r.name)).toEqual(["A", "B", "C"]);
    expect(sortRows(rows, "spend", "asc").map((r) => r.name)).toEqual(["B", "A", "C"]);
    expect(sortRows(rows, "orders", "desc").map((r) => r.name)).toEqual(["A", "B", "C"]);
  });

  it("puts a row that cannot be read yet last, whichever the direction", () => {
    expect(sortRows(rows, "cost_per_order", "asc").map((r) => r.name)).toEqual(["B", "A", "C"]);
    expect(sortRows(rows, "cost_per_order", "desc").map((r) => r.name)).toEqual(["A", "B", "C"]);
    expect(sortValue("spend", rows[2]!)).toBeNull();
  });

  it("leaves the rows it was given as they were", () => {
    const before = rows.map((r) => r.name);
    sortRows(rows, "spend", "asc");
    expect(rows.map((r) => r.name)).toEqual(before);
  });
});
