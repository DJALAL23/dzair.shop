import type { AssetFact, AssetInfo, PlacementFact } from "./report";
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { metaRoasOf } from "./metrics";
import { resultKindOf } from "./report";
import { accountRateOn, addOrder, adsOfUnfollowedAccounts, buildAdsReport, spendInDinars, type AccountRateFact, type RegionFact, centimesPerUnit, deliveryCostOf, derive, emptyMetrics, mergeMetrics, outcomeOf, wasConfirmed, type OrderFact, type RateFact, type ReportFacts, type SpendFact } from "./report";

const spend = (over: Partial<SpendFact> = {}): SpendFact => ({
  adId: "a1", adsetId: "s1", campaignId: "c1", accountId: "acc", day: "2026-11-10", currency: "DZD", spendMicros: 0, impressions: 0, linkClicks: 0,
  landingPageViews: 0, videoPlays: 0, video3sViews: 0, videoThruplays: 0, purchases: 0, purchaseValueMicros: 0, leads: 0, messagingStarted: 0, ...over,
});

const order = (over: Partial<OrderFact> = {}): OrderFact => ({
  orderId: "o1", adId: "a1", status: "new", confirmedAt: null, deliveryFee: 600, shipmentKind: null, handoffState: null, deliveredAt: null, returnedAt: null,
  cancelledAt: null, codAmount: null, shippingCost: null, returnFee: null, driverFee: null, goodsCost: 0, unknownCostUnits: 0, wilayaId: 16, ...over,
});

const delivered = (over: Partial<OrderFact> = {}) =>
  order({ status: "ready", confirmedAt: "2026-11-10T10:00:00Z", shipmentKind: "carrier", handoffState: "accepted", deliveredAt: "2026-11-13T10:00:00Z", codAmount: 5_500, shippingCost: 550, returnFee: 250, goodsCost: 1_800, ...over });
const returned = (over: Partial<OrderFact> = {}) => delivered({ returnedAt: "2026-11-16T10:00:00Z", deliveredAt: null, ...over });

const account = (accountId: string, followed: boolean) => ({ accountId, name: accountId, currency: "DZD", timezoneName: "Africa/Algiers", followed });
const facts = (over: Partial<ReportFacts> = {}): ReportFacts => ({ spend: [], orders: [], rates: [], objects: new Map(), accounts: [account("acc", true)], ...over });
const PERIOD = { from: "2026-11-01", to: "2026-11-30" };

describe("outcomeOf and wasConfirmed", () => {
  it("follow the parcel once a carrier or driver took it, else the order", () => {
    expect(outcomeOf(order())).toBe("in_progress");
    expect(outcomeOf(order({ status: "cancelled" }))).toBe("cancelled");
    expect(outcomeOf(delivered())).toBe("delivered");
    expect(outcomeOf(returned())).toBe("returned");
    // A parcel returned after it was marked delivered is a return.
    expect(outcomeOf(delivered({ returnedAt: "2026-11-20T00:00:00Z" }))).toBe("returned");
    expect(outcomeOf(delivered({ deliveredAt: null, cancelledAt: "2026-11-12T00:00:00Z" }))).toBe("delivery_cancelled");
    expect(outcomeOf(delivered({ deliveredAt: null }))).toBe("in_progress");
    // A handoff the carrier did not accept is not a parcel yet.
    expect(outcomeOf(delivered({ handoffState: "pending" }))).toBe("in_progress");
  });

  it("count an order confirmed once, even cancelled since, and every order that went out", () => {
    expect(wasConfirmed(order())).toBe(false);
    expect(wasConfirmed(order({ status: "unreachable" }))).toBe(false);
    expect(wasConfirmed(order({ status: "cancelled", confirmedAt: "2026-11-10T00:00:00Z" }))).toBe(true);
    for (const status of ["confirmed", "preparing", "ready"]) expect(wasConfirmed(order({ status }))).toBe(true);
    expect(wasConfirmed(order({ status: "cancelled", shipmentKind: "driver" }))).toBe(true);
  });
});

describe("deliveryCostOf", () => {
  it("takes the carrier's price on the parcel, the return fee for a return, a driver's fee for a driver", () => {
    expect(deliveryCostOf(delivered())).toEqual({ amount: 550, source: "carrier" });
    expect(deliveryCostOf(returned())).toEqual({ amount: 250, source: "carrier" });
    expect(deliveryCostOf(delivered({ shipmentKind: "driver", driverFee: 400, shippingCost: null }))).toEqual({ amount: 400, source: "driver" });
    expect(deliveryCostOf(returned({ shipmentKind: "driver", driverFee: 400 }))).toEqual({ amount: 400, source: "driver" });
  });

  it("falls back to the shipping profile's price only for a delivered parcel, as an estimate; never for free delivery or a return", () => {
    expect(deliveryCostOf(delivered({ shippingCost: null }))).toEqual({ amount: 600, source: "estimate" });
    expect(deliveryCostOf(delivered({ shippingCost: null, deliveryFee: 0 }))).toBeNull();
    expect(deliveryCostOf(returned({ returnFee: null }))).toBeNull();
    expect(deliveryCostOf(order())).toBeNull();
    expect(deliveryCostOf(delivered({ shippingCost: 0 }))).toEqual({ amount: 0, source: "carrier" });
  });
});

describe("centimesPerUnit", () => {
  const rates: RateFact[] = [
    { currency: "USD", centimesPerUnit: 25_000, validFrom: "2026-11-01" },
    { currency: "USD", centimesPerUnit: 26_000, validFrom: "2026-11-15" },
    { currency: "EUR", centimesPerUnit: 28_000, validFrom: "2026-11-20" },
  ];
  it("takes the rate in force that day, and none before the first", () => {
    expect(centimesPerUnit(rates, "DZD", "2020-01-01")).toBe(100);
    expect(centimesPerUnit(rates, "USD", "2026-10-31")).toBeNull();
    expect(centimesPerUnit(rates, "USD", "2026-11-01")).toBe(25_000);
    expect(centimesPerUnit(rates, "USD", "2026-11-14")).toBe(25_000);
    expect(centimesPerUnit(rates, "USD", "2026-11-15")).toBe(26_000);
    expect(centimesPerUnit(rates, "EUR", "2026-11-19")).toBeNull();
    expect(centimesPerUnit(rates, "INR", "2026-11-25")).toBeNull();
  });
});

describe("buildAdsReport, by hand", () => {
  const rates: RateFact[] = [{ currency: "USD", centimesPerUnit: 25_000, validFrom: "2026-11-01" }];

  it("sets spend beside the orders and what became of them, and counts the contribution", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        rates,
        // 12 USD over two days at 250 DA = 3,000 DA.
        spend: [spend({ currency: "USD", spendMicros: 4_000_000, impressions: 1_000, linkClicks: 40, video3sViews: 300, videoThruplays: 60 }), spend({ currency: "USD", day: "2026-11-11", spendMicros: 8_000_000, impressions: 1_000, linkClicks: 60, video3sViews: 100, videoThruplays: 20 })],
        orders: [
          delivered({ orderId: "o1" }),
          delivered({ orderId: "o2", shippingCost: null, goodsCost: 1_800, unknownCostUnits: 1 }),
          returned({ orderId: "o3" }),
          order({ orderId: "o4", status: "cancelled", confirmedAt: "2026-11-10T00:00:00Z" }),
          order({ orderId: "o5", status: "new" }),
        ],
      }),
    );
    const m = report.totals.metrics;
    expect(m).toMatchObject({ orders: 5, confirmed: 4, cancelled: 1, shipped: 3, delivered: 2, returned: 1, inProgress: 1, collected: 11_000, goodsCost: 3_600, unknownCostUnits: 1, deliveryCost: 550 + 600 + 250, estimatedDeliveryCost: 600, unknownDeliveryCost: 0 });
    expect(m.spendDzd).toBe(3_000);
    expect(m.spendOwn).toEqual([{ currency: "USD", amount: 12 }]);
    // 11,000 − 3,600 − 1,400 − 3,000
    expect(report.totals.derived).toMatchObject({ spend: 3_000, contribution: 3_000, costPerOrder: 600, costPerConfirmed: 750, costPerDelivered: 1_500, confirmationRate: 0.8, maturity: 0.8, hookRate: 0.2, holdRate: 0.2, clickToOrder: 0.05 });
    expect(report.totals.derived.deliveryRate).toBeCloseTo(2 / 3, 10);
    expect(report.ads).toHaveLength(1);
    expect(report.campaigns.map((c) => c.id)).toEqual(["c1"]);
    expect(report.adsets.map((s) => s.id)).toEqual(["s1"]);
  });

  it("leaves out spend it cannot count in dinars, names it, and then gives no contribution", () => {
    const report = buildAdsReport(PERIOD, facts({ spend: [spend({ currency: "USD", spendMicros: 5_000_000 }), spend({ adId: "a2", currency: "DZD", spendMicros: 1_000_000_000 })] }));
    expect(report.totals.metrics.unratedSpend).toEqual([{ currency: "USD", amount: 5 }]);
    expect(report.totals.metrics.spendDzd).toBe(1_000);
    expect(report.totals.derived).toMatchObject({ spend: null, contribution: null, costPerOrder: null });
    const dzdAd = report.ads.find((a) => a.id === "a2")!;
    expect(dzdAd.derived.spend).toBe(1_000);
  });

  it("keeps orders from an ad no followed account knows apart, but in the totals", () => {
    const report = buildAdsReport(PERIOD, facts({ spend: [spend({ spendMicros: 2_000_000_000 })], orders: [delivered({ adId: "a1" }), delivered({ orderId: "o9", adId: "elsewhere" })] }));
    expect(report.ordersFromUnknownAds.metrics.orders).toBe(1);
    expect(report.ads.map((a) => a.id)).toEqual(["a1"]);
    expect(report.totals.metrics.orders).toBe(2);
  });

  it("counts an ad's orders even on days it spent nothing, when the ad is known", () => {
    const objects: ReportFacts["objects"] = new Map([["a7", { level: "ad", name: "‎فيديو 1", campaignId: "c7", adsetId: "s7", accountId: "acc", effectiveStatus: "PAUSED", thumbnailUrl: "https://x.example/t.jpg", thumbnailExpiresAt: "2026-11-01T00:00:00Z", carriesAdId: true }]]);
    const report = buildAdsReport(PERIOD, facts({ objects, orders: [delivered({ adId: "a7" })] }), "2026-11-15T00:00:00Z");
    expect(report.ads[0]).toMatchObject({ id: "a7", name: "فيديو 1", campaignId: "c7", adsetId: "s7", carriesAdId: true, thumbnailUrl: null });
    expect(report.ordersFromUnknownAds.metrics.orders).toBe(0);
  });

  it("names the spend that brought no order, and how much of it had no URL template", () => {
    const objects: ReportFacts["objects"] = new Map([
      ["a1", { level: "ad", name: "A", campaignId: "c1", adsetId: "s1", accountId: "acc", effectiveStatus: "ACTIVE", thumbnailUrl: null, thumbnailExpiresAt: null, carriesAdId: false }],
      ["a2", { level: "ad", name: "B", campaignId: "c1", adsetId: "s1", accountId: "acc", effectiveStatus: "ACTIVE", thumbnailUrl: null, thumbnailExpiresAt: null, carriesAdId: true }],
    ]);
    const report = buildAdsReport(PERIOD, facts({ objects, spend: [spend({ adId: "a1", spendMicros: 3_000_000_000 }), spend({ adId: "a2", spendMicros: 1_000_000_000 })], orders: [delivered({ adId: "a2" })] }));
    expect(report.spendWithoutOrders).toMatchObject({ ads: 1, adsWithoutTemplate: 1 });
    expect(report.spendWithoutOrders.metrics.spendDzd).toBe(3_000);
  });
});

describe("buildAdsReport tracking health", () => {
  it("counts the active ads of followed accounts without URL parameters, Meta ad orders without an ad id, and accounts that stopped", () => {
    const object = (id: string, accountId: string, status: string, carries: boolean | null) => [id, { level: "ad", name: `\u200e${id}`, campaignId: "c", adsetId: "s", accountId, effectiveStatus: status, thumbnailUrl: null, thumbnailExpiresAt: null, carriesAdId: carries }] as const;
    const report = buildAdsReport(
      PERIOD,
      facts({
        objects: new Map([object("a1", "f", "ACTIVE", false), object("a2", "f", "PAUSED", false), object("a3", "f", "ACTIVE", true), object("a4", "other", "ACTIVE", false), object("a5", "f", "ACTIVE", null)]),
        accounts: [{ accountId: "f", name: "F", currency: "DZD", timezoneName: "Africa/Algiers", followed: true, errorKind: "permission" }, { accountId: "other", name: "O", currency: "DZD", timezoneName: "Africa/Algiers", followed: false, errorKind: "token" }],
        adOrdersWithoutAdId: 4,
      }),
    );
    expect(report.tracking).toEqual({ activeAdsWithoutTemplate: { count: 1, names: ["a1"] }, adOrdersWithoutAdId: 4, accountsWithErrors: 1, ordersFromUnfollowedAccounts: 0, accountsAtMetaPrice: [], repeatOrders: 0, repeatOrdersSent: 0 });
  });
});

describe("an ad account's Real Cost", () => {
  // Meta charged 1,000 DZD; the card was charged 6.69 EUR (6.63 at 150.854 DZD + 0.06 fee); each euro cost 280 DA: 1,873.20 DA.
  const topUp: AccountRateFact = { accountId: "dz", validFrom: "2026-11-16", chargedMicros: 1_000_000_000, paidCentimes: 187_320 };
  const usdRates: RateFact[] = [{ currency: "USD", centimesPerUnit: 25_000, validFrom: "2026-01-01" }];

  it("prices a dinar account's spend at what its top-up really cost, from its first day on", () => {
    expect(spendInDinars({ accountId: "dz", currency: "DZD", day: "2026-11-16", spendMicros: 1_000_000_000 }, [], [topUp])).toBeCloseTo(1_873.2, 6);
    expect(spendInDinars({ accountId: "dz", currency: "DZD", day: "2026-11-20", spendMicros: 500_000_000 }, [], [topUp])).toBeCloseTo(936.6, 6);
    // The day before it, and another account: dinars at face value.
    expect(spendInDinars({ accountId: "dz", currency: "DZD", day: "2026-11-15", spendMicros: 1_000_000_000 }, [], [topUp])).toBe(1_000);
    expect(spendInDinars({ accountId: "other", currency: "DZD", day: "2026-11-20", spendMicros: 1_000_000_000 }, [], [topUp])).toBe(1_000);
  });

  it("wins over the store's exchange rate, and a later top-up over an earlier one", () => {
    // $20 bought at 280 DA: 5,600 DA, so $4 cost 1,120 DA, not the store's 250 a dollar.
    const usd: AccountRateFact = { accountId: "us", validFrom: "2026-11-10", chargedMicros: 20_000_000, paidCentimes: 560_000 };
    const later: AccountRateFact = { accountId: "us", validFrom: "2026-11-14", chargedMicros: 10_000_000, paidCentimes: 300_000 };
    expect(spendInDinars({ accountId: "us", currency: "USD", day: "2026-11-12", spendMicros: 4_000_000 }, usdRates, [usd, later])).toBeCloseTo(1_120, 6);
    expect(spendInDinars({ accountId: "us", currency: "USD", day: "2026-11-14", spendMicros: 4_000_000 }, usdRates, [later, usd])).toBeCloseTo(1_200, 6);
    expect(spendInDinars({ accountId: "us", currency: "USD", day: "2026-11-09", spendMicros: 4_000_000 }, usdRates, [usd, later])).toBe(1_000);
    expect(spendInDinars({ accountId: "us", currency: "EUR", day: "2026-11-09", spendMicros: 4_000_000 }, usdRates, [usd])).toBeNull();
    expect(accountRateOn([usd, later], "us", "2026-11-13")).toBe(usd);
    expect(accountRateOn([usd, later], "us", "2026-11-09")).toBeNull();
  });

  it("counts the report's spend, regions and left after ads at it, keeps Meta's own amount, and names the dinar accounts still at face value", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        accounts: [account("acc", true), account("dz", true)],
        accountRates: [topUp],
        spend: [spend({ accountId: "dz", adId: "d1", day: "2026-11-16", spendMicros: 1_000_000_000 }), spend({ day: "2026-11-16", spendMicros: 300_000_000 })],
        regions: [{ campaignId: "c1", accountId: "dz", day: "2026-11-16", currency: "DZD", wilayaId: 16, spendMicros: 1_000_000_000, impressions: 0, linkClicks: 0 }],
        orders: [delivered({ adId: "d1", codAmount: 5_500, goodsCost: 2_000, shippingCost: 600 })],
      }),
    );
    const d1 = report.ads.find((a) => a.id === "d1")!;
    expect(d1.metrics.spendDzd).toBeCloseTo(1_873.2, 6);
    expect(d1.metrics.spendOwn).toEqual([{ currency: "DZD", amount: 1_000 }]);
    // 5,500 − 2,000 − 600 − 1,873.20
    expect(d1.derived.contribution).toBeCloseTo(1_026.8, 6);
    expect(report.totals.metrics.spendDzd).toBeCloseTo(2_173.2, 6);
    expect(report.wilayas.find((w) => w.wilayaId === 16)!.metrics.spendDzd).toBeCloseTo(1_873.2, 6);
    expect(report.tracking.accountsAtMetaPrice).toEqual(["acc"]);
  });
});

describe("buildAdsReport counts only the followed ad accounts", () => {
  const ad = (accountId: string) => ({ level: "ad", name: accountId, campaignId: `c-${accountId}`, adsetId: `s-${accountId}`, accountId, effectiveStatus: "PAUSED", thumbnailUrl: null, thumbnailExpiresAt: null, carriesAdId: true });
  const kept = (followed: boolean) =>
    facts({
      accounts: [account("acc", true), account("old", followed)],
      objects: new Map([["quiet", ad("old")], ["c-old", { ...ad("old"), level: "campaign" }]]),
      spend: [spend({ spendMicros: 2_000_000_000, impressions: 100 }), spend({ adId: "b1", adsetId: "s-old", campaignId: "c-old", accountId: "old", spendMicros: 7_000_000_000, impressions: 900 })],
      regions: [{ campaignId: "c1", accountId: "acc", day: "2026-11-10", currency: "DZD", wilayaId: 16, spendMicros: 2_000_000_000, impressions: 100, linkClicks: 0 }, { campaignId: "c-old", accountId: "old", day: "2026-11-10", currency: "DZD", wilayaId: 31, spendMicros: 7_000_000_000, impressions: 900, linkClicks: 0 }],
      orders: [delivered({ orderId: "o1" }), delivered({ orderId: "o2", adId: "b1", wilayaId: 31 }), delivered({ orderId: "o3", adId: "quiet", wilayaId: 31 }), delivered({ orderId: "o4", adId: "nobody" })],
    });

  it("leaves out an account no longer followed: its spend, its regions and its ads' orders, which it counts", () => {
    const report = buildAdsReport(PERIOD, kept(false));
    expect(report.totals.metrics).toMatchObject({ spendDzd: 2_000, impressions: 100, orders: 2 });
    expect(report.ads.map((a) => a.id)).toEqual(["a1"]);
    expect(report.campaigns.map((c) => c.id)).toEqual(["c1"]);
    expect(report.adsets.map((s) => s.id)).toEqual(["s1"]);
    expect(report.wilayas.map((w) => [w.wilayaId, w.metrics.spendDzd, w.metrics.orders])).toEqual([[16, 2_000, 2]]);
    expect(report.ordersFromUnknownAds.metrics.orders).toBe(1);
    expect(report.tracking.ordersFromUnfollowedAccounts).toBe(2);
  });

  it("counts it all again once the account is followed again", () => {
    const report = buildAdsReport(PERIOD, kept(true));
    expect(report.totals.metrics).toMatchObject({ spendDzd: 9_000, impressions: 1_000, orders: 4 });
    expect(report.ads.map((a) => a.id).sort()).toEqual(["a1", "b1", "quiet"]);
    expect(report.wilayas.find((w) => w.wilayaId === 31)!.metrics).toMatchObject({ spendDzd: 7_000, orders: 2 });
    expect(report.tracking.ordersFromUnfollowedAccounts).toBe(0);
  });

  it("knows an unfollowed account's ads by their spend and by the ads read", () => {
    expect([...adsOfUnfollowedAccounts(kept(false))].sort()).toEqual(["b1", "quiet"]);
    expect(adsOfUnfollowedAccounts(kept(true)).size).toBe(0);
  });
});

describe("buildAdsReport names the repeat orders", () => {
  it("counts the open orders that repeat a customer's order of the day before, never a cancelled one, never one of an account not followed", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        accounts: [account("acc", true), account("off", false)],
        spend: [spend({ adId: "x1", accountId: "off" })],
        orders: [
          order({ orderId: "first" }),
          order({ orderId: "again", repeatOf: "ORD-1" }),
          order({ orderId: "again-cancelled", repeatOf: "ORD-1", status: "cancelled" }),
          order({ orderId: "elsewhere", adId: "x1", repeatOf: "ORD-9" }),
        ],
      }),
    );
    expect(report.tracking.repeatOrders).toBe(1);
  });
});

describe("Meta's result", () => {
  it("is what the ad set optimises for, else what the campaign aims at", () => {
    expect(resultKindOf({ promotedEvent: "PURCHASE" }, { objective: "OUTCOME_LEADS" })).toBe("purchases");
    expect(resultKindOf({ promotedEvent: "LEAD" }, undefined)).toBe("leads");
    expect(resultKindOf({ promotedEvent: null }, { objective: "OUTCOME_SALES" })).toBe("purchases");
    expect(resultKindOf(undefined, { objective: "OUTCOME_ENGAGEMENT" })).toBe("messaging");
    expect(resultKindOf(undefined, { objective: "PAGE_LIKES" })).toBeNull();
  });

  it("follows each ad to its campaign, and names the report's when every campaign agrees", () => {
    const obj = (level: string, extra: object) => ({ level, name: level, campaignId: "c1", adsetId: "s1", accountId: "acc", effectiveStatus: "ACTIVE", thumbnailUrl: null, thumbnailExpiresAt: null, carriesAdId: true, ...extra });
    const sales = buildAdsReport(PERIOD, facts({ spend: [spend({ spendMicros: 1_000_000, messagingStarted: 1 })], objects: new Map([["c1", obj("campaign", { objective: "OUTCOME_SALES" })], ["s1", obj("adset", { promotedEvent: "PURCHASE" })]]) }));
    expect([sales.resultKind, sales.campaigns[0]!.resultKind, sales.adsets[0]!.resultKind, sales.ads[0]!.resultKind]).toEqual(["purchases", "purchases", "purchases", "purchases"]);
    const mixed = buildAdsReport(PERIOD, facts({ spend: [spend({ spendMicros: 1_000_000 }), spend({ adId: "a2", adsetId: "s2", campaignId: "c2", spendMicros: 1_000_000 })], objects: new Map([["c1", obj("campaign", { objective: "OUTCOME_SALES" })], ["c2", obj("campaign", { objective: "OUTCOME_LEADS" })]]) }));
    expect(mixed.resultKind).toBeNull();
  });
});

describe("ROAS", () => {
  it("is cash collected over real spend, the orders' value over real spend, and Meta's own in the account's currency", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        accounts: [{ ...account("eur", true), currency: "EUR" }],
        spend: [spend({ accountId: "eur", currency: "EUR", spendMicros: 10_000_000, purchases: 2, purchaseValueMicros: 650_000_000 })],
        accountRates: [{ accountId: "eur", validFrom: "2026-11-01", chargedMicros: 10_000_000, paidCentimes: 280_000 }],
        orders: [delivered({ orderId: "d", codAmount: 8_100, orderValue: 8_100 }), order({ orderId: "o", orderValue: 8_100 })],
      }),
    );
    const { metrics: m, derived: d } = report.totals;
    expect(m.orderValue).toBe(16_200);
    expect(m.metaPurchaseValueOwn).toEqual([{ currency: "EUR", amount: 650 }]);
    expect(d.roas).toBeCloseTo(8_100 / 2_800, 9);
    expect(d.orderedRoas).toBeCloseTo(16_200 / 2_800, 9);
    expect(d.metaRoas).toBeCloseTo(65, 9);
  });

  it("stays blank when it cannot be read: no spend, spend without a rate, or Meta's across two currencies", () => {
    expect(derive(emptyMetrics())).toMatchObject({ roas: null, orderedRoas: null, metaRoas: null });
    const unrated = buildAdsReport(PERIOD, facts({ accounts: [{ ...account("usd", true), currency: "USD" }], spend: [spend({ accountId: "usd", currency: "USD", spendMicros: 5_000_000 })], orders: [delivered()] }));
    expect(unrated.totals.derived).toMatchObject({ roas: null, orderedRoas: null });
    expect(metaRoasOf({ spendOwn: [{ currency: "EUR", amount: 10 }, { currency: "DZD", amount: 100 }], metaPurchaseValueOwn: [{ currency: "EUR", amount: 50 }] })).toBeNull();
    expect(metaRoasOf({ spendOwn: [{ currency: "DZD", amount: 100 }], metaPurchaseValueOwn: [] })).toBeNull();
    expect(metaRoasOf({ spendOwn: [], metaPurchaseValueOwn: [{ currency: "DZD", amount: 100 }] })).toBeNull();
  });
});

describe("addOrder counts the orders waiting for their confirmation call", () => {
  it("counts an open order neither confirmed nor handed over, and nothing else", () => {
    const m = emptyMetrics();
    addOrder(m, order());
    addOrder(m, order({ status: "unreachable" }));
    addOrder(m, order({ status: "confirmed" }));
    addOrder(m, order({ status: "cancelled" }));
    addOrder(m, delivered({ deliveredAt: null }));
    addOrder(m, delivered());
    expect(m).toMatchObject({ orders: 6, toConfirm: 2, inProgress: 4 });
  });
});

describe("buildAdsReport sets the orders beside what Meta was told", () => {
  it("counts the repeats and the orders sent to Meta on every row, and names the repeats still sent", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        accounts: [account("acc", true), { ...account("eur", true), currency: "EUR" }],
        spend: [spend({ adId: "a1", spendMicros: 1_000_000_000 }), spend({ adId: "e1", accountId: "eur", currency: "EUR", spendMicros: 14_080_000 })],
        accountRates: [{ accountId: "eur", validFrom: "2026-11-01", chargedMicros: 10_000_000, paidCentimes: 280_000 }],
        orders: [
          order({ orderId: "first", sentToMeta: true }),
          order({ orderId: "again-sent", repeatOf: "ORD-1", sentToMeta: true }),
          order({ orderId: "again-held", repeatOf: "ORD-1" }),
          order({ orderId: "again-cancelled", repeatOf: "ORD-1", status: "cancelled", sentToMeta: true }),
          order({ orderId: "eur", adId: "e1", sentToMeta: true }),
        ],
      }),
    );
    expect(report.totals.metrics).toMatchObject({ orders: 5, repeats: 2, sentToMeta: 4 });
    expect(report.ads.find((ad) => ad.id === "a1")!.metrics).toMatchObject({ orders: 4, repeats: 2, sentToMeta: 3 });
    expect(report.tracking).toMatchObject({ repeatOrders: 2, repeatOrdersSent: 1 });
    expect(report.byAccount.map((a) => [a.accountId, a.currency, a.metrics.spendOwn, a.metrics.orders])).toEqual([
      ["eur", "EUR", [{ currency: "EUR", amount: 14.08 }], 1],
      ["acc", "DZD", [{ currency: "DZD", amount: 1_000 }], 4],
    ]);
    expect(report.byAccount[0]!.metrics.spendDzd).toBeCloseTo(3_942.4, 6);
    expect(report.byAccount.reduce((sum, a) => sum + a.metrics.spendDzd, 0)).toBeCloseTo(report.totals.metrics.spendDzd, 6);
  });

  it("leaves an account no longer followed out of the accounts", () => {
    const report = buildAdsReport(PERIOD, facts({ accounts: [account("acc", true), account("off", false)], spend: [spend({ spendMicros: 1_000_000 }), spend({ adId: "x", accountId: "off", spendMicros: 1_000_000 })] }));
    expect(report.byAccount.map((a) => a.accountId)).toEqual(["acc"]);
  });
});

describe("buildAdsReport by placement", () => {
  const at = (publisherPlatform: string, platformPosition: string, spend: number, over: Partial<PlacementFact> = {}): PlacementFact => ({
    accountId: "acc", day: "2026-11-17", currency: "DZD", publisherPlatform, platformPosition, spendMicros: spend * 1_000_000, impressions: 100, linkClicks: 10, purchases: 0, ...over,
  });
  const clicked = (placement: string | null, n: number, over: Partial<OrderFact> = {}) =>
    Array.from({ length: n }, (_, i) => order({ orderId: `${placement}-${i}`, placement, siteSource: placement?.startsWith("Instagram") ? "ig" : "fb", ...over }));

  it("sets Meta's spend where it showed the ads beside the orders whose click came from there, at the account's real cost", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        accounts: [account("acc", true), account("off", false)],
        accountRates: [{ accountId: "acc", validFrom: "2026-11-16", chargedMicros: 1_000_000_000, paidCentimes: 187_320 }],
        placements: [
          at("facebook", "feed", 400, { purchases: 6 }),
          at("facebook", "facebook_profile_feed", 100, { purchases: 1 }),
          at("facebook", "facebook_reels", 1_000, { purchases: 10 }),
          at("instagram", "instagram_stories", 100),
          at("facebook", "feed", 9_999, { accountId: "off" }),
        ],
        orders: [...clicked("Facebook_Mobile_Feed", 10), ...clicked("Facebook_Mobile_Reels", 12), ...clicked("Instagram_Feed", 1), ...clicked(null, 2), order({ orderId: "ig-short", placement: "Mobile_Stories", siteSource: "ig" })],
      }),
    );
    const row = (placement: string | null) => report.placements.find((p) => p.placement === placement)!;
    expect(report.placements.map((p) => p.placement)).toEqual(["facebook_reels", "facebook_feed", "instagram_stories", "instagram_feed", null]);
    expect(row("facebook_feed").metrics).toMatchObject({ orders: 10, metaPurchases: 7, impressions: 200 });
    expect(row("facebook_feed").metrics.spendDzd).toBeCloseTo(936.6, 6);
    expect(row("facebook_feed").derived.costPerOrder).toBeCloseTo(93.66, 6);
    expect(row("facebook_reels").metrics).toMatchObject({ orders: 12 });
    expect(row("facebook_reels").metrics.spendDzd).toBeCloseTo(1_873.2, 6);
    expect(row("instagram_stories").metrics).toMatchObject({ orders: 1 });
    expect(row("instagram_feed").metrics).toMatchObject({ spendDzd: 0, orders: 1 });
    expect(row(null).metrics).toMatchObject({ spendDzd: 0, orders: 2 });
  });

  it("adds up, orders and spend, to the report's own totals over followed accounts", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        spend: [spend({ spendMicros: 1_500_000_000 })],
        placements: [at("facebook", "feed", 500), at("facebook", "facebook_reels", 1_000)],
        orders: [...clicked("Facebook_Mobile_Feed", 3), ...clicked(null, 1)],
      }),
    );
    const sum = report.placements.reduce((m, p) => ({ spend: m.spend + p.metrics.spendDzd, orders: m.orders + p.metrics.orders }), { spend: 0, orders: 0 });
    expect(sum.orders).toBe(report.totals.metrics.orders);
    expect(sum.spend).toBeCloseTo(report.totals.metrics.spendDzd, 6);
  });
});

describe("buildAdsReport by video, image, headline and text", () => {
  const shown = (adId: string, assetKey: string, kind: AssetFact["kind"], spend: number, over: Partial<AssetFact> = {}): AssetFact => ({
    adId, accountId: "acc", day: "2026-11-17", currency: "DZD", assetKey, kind, spendMicros: spend * 1_000_000, impressions: 1_000, linkClicks: 50, purchases: 0, video3sViews: 0, ...over,
  });
  const info = new Map<string, AssetInfo>([
    ["acc|video:1495", { kind: "video", name: "Once your baby can stand.mp4", text: null, thumbnailUrl: "https://t/1.jpg" }],
    ["acc|video:1340", { kind: "video", name: "Bath time alone.mp4", text: null, thumbnailUrl: null }],
    ["acc|title:1", { kind: "title", name: null, text: "Un bain plus confortable", thumbnailUrl: null }],
    ["acc|title:2", { kind: "title", name: null, text: "Un bain plus confortable", thumbnailUrl: null }],
  ]);

  it("makes one row of a video every ad showed, groups a headline by its words, and says how much Meta split", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        spend: [spend({ adId: "fr", spendMicros: 1_919_160_000 }), spend({ adId: "ar", spendMicros: 43_520_000 }), spend({ adId: "post", spendMicros: 100_000_000 })],
        assets: [
          shown("ar", "video:1495", "video", 29.84),
          shown("fr", "video:1495", "video", 1_842.38, { purchases: 22, video3sViews: 3_000 }),
          shown("fr", "video:1340", "video", 80.22, { video3sViews: 140 }),
          shown("fr", "title:1", "title", 446.79),
          shown("fr", "title:2", "title", 1_479.75, { purchases: 22 }),
          shown("x", "video:9", "video", 5_000, { accountId: "off" }),
        ],
        assetInfo: info,
        objects: new Map([["fr", { level: "ad", name: "Ad fr", campaignId: "c1", adsetId: "s1", accountId: "acc", effectiveStatus: "ACTIVE", thumbnailUrl: null, thumbnailExpiresAt: null, carriesAdId: true }]]),
        accounts: [account("acc", true), account("off", false)],
      }),
    );
    const media = report.creatives.media;
    expect(media.rows.map((r) => [r.key, r.name, r.ads])).toEqual([
      ["video:1495", "Once your baby can stand.mp4", 2],
      ["video:1340", "Bath time alone.mp4", 1],
    ]);
    expect(media.rows[0]!.metrics).toMatchObject({ metaPurchases: 22, video3sViews: 3_000, videoThruplays: 0, impressions: 2_000 });
    expect(media.rows[0]!.inAds.map((ad) => [ad.id, ad.name, ad.metrics.metaPurchases])).toEqual([
      ["fr", "Ad fr", 22],
      ["ar", "ar", 0],
    ]);
    expect(media.rows[0]!.inAds[0]!.metrics.spendDzd).toBeCloseTo(1_842.38, 6);
    expect(media.rows[0]!.inAds[1]!.derived.spend).toBeCloseTo(29.84, 6);
    expect(media.rows[1]!.inAds.map((ad) => ad.id)).toEqual(["fr"]);
    expect(media.rows[0]!.metrics.spendDzd).toBeCloseTo(1_872.22, 6);
    expect(media.splitDzd).toBeCloseTo(1_952.44, 6);
    expect(media.totalDzd).toBeCloseTo(2_062.68, 6);
    expect(report.creatives.titles.rows).toEqual([expect.objectContaining({ key: "title:Un bain plus confortable", text: "Un bain plus confortable", ads: 1, metrics: expect.objectContaining({ metaPurchases: 22 }) })]);
    expect(report.creatives.bodies).toEqual({ rows: [], splitDzd: 0, totalDzd: media.totalDzd });
  });

  it("shows an ad with one video Meta does not split as that video, whole, with its orders; never one Meta split", () => {
    const object = (videoId: string | null) => ({ level: "ad", name: `Ad ${videoId}`, campaignId: "c1", adsetId: "s1", accountId: "acc", effectiveStatus: "PAUSED", thumbnailUrl: "https://t/ad.jpg", thumbnailExpiresAt: null, carriesAdId: true, videoId });
    const report = buildAdsReport(
      PERIOD,
      facts({
        spend: [spend({ adId: "one", spendMicros: 300_000_000, purchases: 2 }), spend({ adId: "split", spendMicros: 100_000_000 }), spend({ adId: "image", spendMicros: 50_000_000 }), spend({ adId: "same", spendMicros: 10_000_000 })],
        orders: [order({ orderId: "o1", adId: "one" }), order({ orderId: "o2", adId: "one" })],
        assets: [shown("split", "video:1495", "video", 100)],
        assetInfo: info,
        objects: new Map([["one", object("777")], ["split", object("888")], ["image", object(null)], ["same", object("1495")]]),
      }),
    );
    const media = report.creatives.media;
    expect(media.rows.map((r) => [r.key, r.name, r.wholeAd ?? false, r.metrics.orders, r.metrics.metaPurchases])).toEqual([
      ["video:777", "Ad 777", true, 2, 2],
      ["video:1495", "Once your baby can stand.mp4", false, 0, 0],
      ["ad:same", "Ad 1495", true, 0, 0],
    ]);
    expect(media.rows[0]).toMatchObject({ thumbnailUrl: "https://t/ad.jpg", ads: 1, inAds: [expect.objectContaining({ id: "one" })] });
    expect(media.splitDzd).toBeCloseTo(410, 6);
    expect(media.totalDzd).toBeCloseTo(460, 6);
  });

  it("still shows an asset Meta split before its name was read", () => {
    const report = buildAdsReport(PERIOD, facts({ assets: [shown("fr", "video:77", "video", 10)] }));
    expect(report.creatives.media.rows[0]).toMatchObject({ key: "video:77", kind: "video", name: null, thumbnailUrl: null });
  });
});

describe("buildAdsReport by wilaya", () => {
  const region = (over: Partial<RegionFact>): RegionFact => ({ campaignId: "c1", accountId: "acc", day: "2026-11-10", currency: "DZD", wilayaId: 16, spendMicros: 0, impressions: 0, linkClicks: 0, ...over });

  it("sets Meta's spend in a region beside the orders from it, counting a newer wilaya in the one it was cut from", () => {
    const report = buildAdsReport(
      PERIOD,
      facts({
        regions: [region({ wilayaId: 28, spendMicros: 1_500_000_000, linkClicks: 30 }), region({ wilayaId: 16, spendMicros: 500_000_000 }), region({ wilayaId: null, spendMicros: 20_000_000 })],
        // Bou Saâda (68) was cut from M'Sila (28): Meta counts it as "M'Sila Province".
        orders: [delivered({ orderId: "o1", wilayaId: 68 }), delivered({ orderId: "o2", wilayaId: 28 }), returned({ orderId: "o3", wilayaId: 28 }), order({ orderId: "o4", wilayaId: 16 }), order({ orderId: "o5", wilayaId: null })],
      }),
    );
    const of = (id: number | null) => report.wilayas.find((w) => w.wilayaId === id)!;
    expect(report.wilayas.map((w) => w.wilayaId)).toEqual([28, 16, null]);
    expect(of(28).metrics).toMatchObject({ spendDzd: 1_500, linkClicks: 30, orders: 3, delivered: 2, returned: 1 });
    expect(of(28).derived).toMatchObject({ costPerDelivered: 750 });
    expect(of(28).derived.deliveryRate).toBeCloseTo(2 / 3, 10);
    expect(of(16).metrics).toMatchObject({ spendDzd: 500, orders: 1, delivered: 0 });
    expect(of(null).metrics).toMatchObject({ spendDzd: 20, orders: 1 });
  });

  it("adds up to the orders of the period, and to the region spend", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ w: fc.option(fc.integer({ min: 1, max: 69 })), micros: fc.integer({ min: 0, max: 9_000_000_000 }) }), { maxLength: 25 }),
        fc.array(fc.option(fc.integer({ min: 1, max: 69 })), { maxLength: 25 }),
        (regions, orderWilayas) => {
          const report = buildAdsReport(PERIOD, facts({ regions: regions.map((r) => region({ wilayaId: r.w === null ? null : Math.min(r.w, 48), spendMicros: r.micros })), orders: orderWilayas.map((w, i) => delivered({ orderId: `o${i}`, wilayaId: w })) }));
          const sum = report.wilayas.reduce((acc, w) => mergeMetrics(acc, w.metrics), emptyMetrics());
          expect(sum.orders).toBe(orderWilayas.length);
          expect(sum.spendDzd).toBeCloseTo(regions.reduce((t, r) => t + r.micros, 0) / 1_000_000, 4);
          expect(report.wilayas.every((w) => w.wilayaId === null || (w.wilayaId >= 1 && w.wilayaId <= 48))).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("buildAdsReport: sums always agree", () => {
  const arbSpend = fc.record({
    ad: fc.constantFrom("a1", "a2", "a3", "a4"),
    day: fc.constantFrom("2026-11-01", "2026-11-02", "2026-11-03"),
    currency: fc.constantFrom("DZD", "USD", "EUR"),
    micros: fc.integer({ min: 0, max: 50_000_000_000 }),
    impressions: fc.integer({ min: 0, max: 100_000 }),
  });
  const arbOrder = fc.record({
    ad: fc.constantFrom("a1", "a2", "a3", "a4", "x9"),
    kind: fc.constantFrom("open", "cancelled", "delivered", "returned", "lost"),
    cod: fc.integer({ min: 0, max: 20_000 }),
    goods: fc.integer({ min: 0, max: 10_000 }),
    ship: fc.option(fc.integer({ min: 0, max: 1_500 })),
  });
  const parentOf = (ad: string) => ({ a1: ["s1", "c1"], a2: ["s1", "c1"], a3: ["s2", "c1"], a4: ["s3", "c2"] })[ad as "a1"];

  it("campaigns, ad sets and ads each add up to the totals, and the contribution is its parts", () => {
    fc.assert(
      fc.property(fc.array(arbSpend, { maxLength: 30 }), fc.array(arbOrder, { maxLength: 30 }), fc.boolean(), (spends, orderList, withRates) => {
        const rates: RateFact[] = withRates ? [{ currency: "USD", centimesPerUnit: 24_500, validFrom: "2026-11-02" }, { currency: "EUR", centimesPerUnit: 27_000, validFrom: "2026-10-01" }] : [];
        const report = buildAdsReport(
          PERIOD,
          facts({
            rates,
            spend: spends.map((s) => { const [adsetId, campaignId] = parentOf(s.ad); return spend({ adId: s.ad, adsetId, campaignId, day: s.day, currency: s.currency, spendMicros: s.micros, impressions: s.impressions }); }),
            orders: orderList.map((o, i) =>
              o.kind === "open" ? order({ orderId: `o${i}`, adId: o.ad }) :
              o.kind === "cancelled" ? order({ orderId: `o${i}`, adId: o.ad, status: "cancelled" }) :
              o.kind === "lost" ? delivered({ orderId: `o${i}`, adId: o.ad, deliveredAt: null, cancelledAt: "2026-11-05T00:00:00Z" }) :
              (o.kind === "delivered" ? delivered : returned)({ orderId: `o${i}`, adId: o.ad, codAmount: o.cod, goodsCost: o.goods, shippingCost: o.ship, returnFee: o.ship }),
            ),
          }),
        );
        const sum = (rows: { metrics: ReturnType<typeof emptyMetrics> }[]) => rows.reduce((acc, r) => mergeMetrics(acc, r.metrics), emptyMetrics());
        const levels = [sum(report.ads), sum(report.adsets), sum(report.campaigns)];
        for (const level of levels) {
          expect(level.orders + report.ordersFromUnknownAds.metrics.orders).toBe(report.totals.metrics.orders);
          expect(level.spendDzd).toBeCloseTo(report.totals.metrics.spendDzd, 6);
          expect(level.collected + report.ordersFromUnknownAds.metrics.collected).toBe(report.totals.metrics.collected);
          expect(level.impressions).toBe(report.totals.metrics.impressions);
        }
        const m = report.totals.metrics;
        expect(m.orders).toBe(orderList.length);
        expect(m.cancelled + m.delivered + m.returned + m.deliveryCancelled + m.inProgress).toBe(m.orders);
        expect(m.delivered + m.returned).toBeLessThanOrEqual(m.shipped);
        const d = report.totals.derived;
        if (d.contribution !== null) expect(d.contribution).toBeCloseTo(m.collected - m.goodsCost - m.deliveryCost - m.spendDzd, 1);
        else expect(m.unratedSpend.length).toBeGreaterThan(0);
        const own = m.spendOwn.reduce((s, x) => s + x.amount, 0);
        expect(own).toBeCloseTo(spends.reduce((s, x) => s + x.micros, 0) / 1_000_000, 4);
      }),
      { numRuns: 400 },
    );
  });

  it("leaves out a row with nothing in it, and keeps one with only Meta's late results", () => {
    const report = buildAdsReport(PERIOD, facts({ spend: [spend({ adId: "a1" }), spend({ adId: "a2", purchases: 1 }), spend({ adId: "a3", spendMicros: 1 })] }));
    expect(report.ads.map((a) => a.id).sort()).toEqual(["a2", "a3"]);
    expect(report.campaigns).toHaveLength(1);
  });

  it("orders each list by spend, then orders", () => {
    const report = buildAdsReport(PERIOD, facts({ spend: [spend({ adId: "a1", spendMicros: 1_000_000 }), spend({ adId: "a2", spendMicros: 9_000_000 })] }));
    expect(report.ads.map((a) => a.id)).toEqual(["a2", "a1"]);
  });

  it("derives nothing it cannot", () => {
    expect(derive(emptyMetrics())).toMatchObject({ spend: 0, contribution: 0, costPerOrder: null, confirmationRate: null, deliveryRate: null, maturity: null, hookRate: null });
    const m = emptyMetrics();
    addOrder(m, order());
    expect(derive(m)).toMatchObject({ maturity: 0, deliveryRate: null, costPerOrder: 0 });
  });
});
