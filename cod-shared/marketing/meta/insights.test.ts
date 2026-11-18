import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { adDayOf, AD_DAY_FIELDS, ASSET_DAY_FIELDS, assetDayOf, assetOf, META_RESULTS, PLACEMENT_DAY_FIELDS, placementDayOf, regionDayOf, toCount, toMicros, type AdDay } from "./insights";
import { LIFETIME, rowsOf } from "./fixtures";

describe("toMicros", () => {
  it("reads Meta's money strings exactly", () => {
    expect(toMicros("15381.93")).toBe(15_381_930_000);
    expect(toMicros("0.02")).toBe(20_000);
    expect(toMicros("26.499406")).toBe(26_499_406);
    expect(toMicros("0")).toBe(0);
    expect(toMicros("7")).toBe(7_000_000);
    expect(toMicros("0.0000004")).toBe(0);
    expect(toMicros("0.0000005")).toBe(1);
    expect(toMicros("1.9999995")).toBe(2_000_000);
    expect(toMicros(" 3.5 ")).toBe(3_500_000);
  });

  it("refuses what is not a plain non-negative decimal", () => {
    for (const bad of ["", "-1", "1e3", "1,5", "abc", "1.", ".5", null, undefined, {}, "1234567890123"]) expect(toMicros(bad)).toBeNull();
    expect(toMicros(Number.NaN)).toBeNull();
    expect(toMicros(12.5)).toBe(12_500_000);
  });

  it("sums to the same micros whatever the order (exact, unlike floats)", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 99_999 }), fc.integer({ min: 0, max: 999_999 })), { maxLength: 60 }), (parts) => {
        const strings = parts.map(([whole, micros]) => `${whole}.${String(micros).padStart(6, "0")}`);
        const expected = parts.reduce((sum, [whole, micros]) => sum + whole * 1_000_000 + micros, 0);
        const forward = strings.reduce((sum, s) => sum + toMicros(s)!, 0);
        const backward = [...strings].reverse().reduce((sum, s) => sum + toMicros(s)!, 0);
        return forward === expected && backward === expected;
      }),
    );
  });
});

describe("toCount", () => {
  it("reads counts and refuses the rest", () => {
    expect(toCount("441447")).toBe(441_447);
    expect(toCount(3)).toBe(3);
    for (const bad of ["1.5", "-2", "", "x", 1.5, -1, null]) expect(toCount(bad)).toBeNull();
  });
});

const days = (name: string) => rowsOf(name).map((row) => adDayOf(row));
const sum = (list: AdDay[], read: (day: AdDay) => number) => list.reduce((total, day) => total + read(day), 0);

describe("adDayOf on the real sales account (USD, video ads)", () => {
  const list = days("usd-sales-ad-days");

  it("keeps every row", () => {
    expect(list.every((day) => day !== null)).toBe(true);
  });

  const kept = list as AdDay[];

  it("adds up to Meta's own lifetime totals", () => {
    const life = LIFETIME.usdSales;
    expect(sum(kept, (d) => d.spendMicros)).toBe(toMicros(life.spend));
    expect(sum(kept, (d) => d.impressions)).toBe(life.impressions);
    expect(sum(kept, (d) => d.clicks)).toBe(life.clicks);
    expect(sum(kept, (d) => d.linkClicks)).toBe(life.linkClicks);
    expect(sum(kept, (d) => d.outboundClicks)).toBe(life.outboundClicks);
    expect(sum(kept, (d) => d.results.purchases.value)).toBe(life.purchases);
    expect(sum(kept, (d) => d.results.checkouts.value)).toBe(life.checkouts);
    expect(sum(kept, (d) => d.results.contentViews.value)).toBe(life.contentViews);
    expect(sum(kept, (d) => d.results.messagingStarted.value)).toBe(life.messagingStarted);
    expect(sum(kept, (d) => d.landingPageViews)).toBe(life.landingPageViews);
    expect(sum(kept, (d) => d.videoThreeSecondViews)).toBe(life.videoThreeSecondViews);
    expect(sum(kept, (d) => d.videoPlays)).toBe(life.videoPlays);
    expect(sum(kept, (d) => d.videoThruPlays)).toBe(life.videoThruPlays);
    expect(sum(kept, (d) => d.videoP25)).toBe(life.videoP25);
    expect(sum(kept, (d) => d.videoP100)).toBe(life.videoP100);
  });

  it("keeps the purchase value Meta reports per day; its rounded total can differ by cents", () => {
    // Meta's account total says 330.95; its day rows, each rounded, add to 330.96.
    const total = sum(kept, (d) => d.purchaseValue.valueMicros);
    expect(Math.abs(total - toMicros(LIFETIME.usdSales.purchaseValue)!)).toBeLessThanOrEqual(10_000 * kept.length);
    expect(total).toBe(330_960_000);
  });

  it("keeps windows apart: Meta's number is not their sum", () => {
    const sixPurchases = kept.find((d) => d.results.purchases.value === 6)!;
    expect(sixPurchases.results.purchases.windows).toEqual({ "1d_click": 5, "7d_click": 5, "28d_click": 5, "1d_view": 1 });
    expect(sixPurchases.attributionSetting).toBe("1d_view_7d_click_1d_ev");
  });

  it("keeps days that have results and no spend (counted on the day they happened)", () => {
    const late = kept.filter((d) => d.spendMicros === 0 && Object.values(d.results).some((r) => Object.keys(r.windows).length > 0));
    expect(late.length).toBeGreaterThan(0);
    expect(late.every((d) => d.impressions === 0)).toBe(true);
  });

  it("reads the currency on every row", () => {
    expect(new Set(kept.map((d) => d.currency))).toEqual(new Set(["USD"]));
  });
});

describe("adDayOf on the real lead account (DZD)", () => {
  const kept = days("dzd-leads-ad-days") as AdDay[];

  it("adds up to Meta's own lifetime totals", () => {
    const life = LIFETIME.dzdLeads;
    expect(kept.every((d) => d !== null)).toBe(true);
    expect(sum(kept, (d) => d.spendMicros)).toBe(toMicros(life.spend));
    expect(sum(kept, (d) => d.impressions)).toBe(life.impressions);
    expect(sum(kept, (d) => d.clicks)).toBe(life.clicks);
    expect(sum(kept, (d) => d.linkClicks)).toBe(life.linkClicks);
    expect(sum(kept, (d) => d.outboundClicks)).toBe(life.outboundClicks);
    expect(sum(kept, (d) => d.results.leads.value)).toBe(life.leads);
    expect(sum(kept, (d) => d.results.messagingStarted.value)).toBe(life.messagingStarted);
    expect(sum(kept, (d) => d.landingPageViews)).toBe(life.landingPageViews);
    expect(sum(kept, (d) => d.videoThreeSecondViews)).toBe(life.videoThreeSecondViews);
    expect(sum(kept, (d) => d.videoPlays)).toBe(life.videoPlays);
    expect(sum(kept, (d) => d.videoThruPlays)).toBe(life.videoThruPlays);
    expect(sum(kept, (d) => d.videoP25)).toBe(life.videoP25);
    expect(sum(kept, (d) => d.videoP100)).toBe(life.videoP100);
    expect(sum(kept, (d) => d.results.purchases.value)).toBe(0);
  });
});

describe("adDayOf: rows it refuses", () => {
  const good = { account_id: "1", campaign_id: "2", adset_id: "3", ad_id: "4", date_start: "2026-11-01", date_stop: "2026-11-01", spend: "1.5" };

  it("needs every id and one day", () => {
    expect(adDayOf(good)?.spendMicros).toBe(1_500_000);
    for (const key of ["account_id", "campaign_id", "adset_id", "ad_id", "date_start"] as const) {
      expect(adDayOf({ ...good, [key]: undefined })).toBeNull();
    }
    expect(adDayOf({ ...good, ad_id: "12a" })).toBeNull();
    expect(adDayOf({ ...good, date_start: "01/11/2026" })).toBeNull();
    // A row over two days is not a day row.
    expect(adDayOf({ ...good, date_stop: "2026-11-02" })).toBeNull();
  });

  it("reads missing numbers as zero and ignores action names it does not keep", () => {
    const day = adDayOf({ ...good, actions: [{ action_type: "omni_purchase", value: "9" }, { action_type: "purchase", value: "9" }, { bogus: true }, "x"] })!;
    expect(day.results.purchases).toEqual({ value: 0, windows: {} });
    expect(day.impressions).toBe(0);
    expect(day.videoPlays).toBe(0);
  });

  it("takes each result by its one exact name", () => {
    const actions = Object.values(META_RESULTS).map((type, i) => ({ action_type: type, value: String(i + 1), "7d_click": String(i + 1) }));
    const day = adDayOf({ ...good, actions })!;
    expect(Object.values(day.results).map((r) => r.value)).toEqual(Object.values(META_RESULTS).map((_, i) => i + 1));
  });
});

describe("the fields asked", () => {
  it("are the ones the recordings were made with (Meta refuses the whole call for one unknown field)", () => {
    expect(AD_DAY_FIELDS).toEqual([
      "account_id", "account_currency", "campaign_id", "adset_id", "ad_id", "date_start", "date_stop", "attribution_setting",
      "spend", "impressions", "reach", "clicks", "inline_link_clicks", "outbound_clicks", "actions", "action_values",
      "video_play_actions", "video_thruplay_watched_actions", "video_p25_watched_actions", "video_p50_watched_actions",
      "video_p75_watched_actions", "video_p95_watched_actions", "video_p100_watched_actions",
    ]);
  });
});

describe("regionDayOf", () => {
  it("adds up to the account's spend, to the cent, on both real accounts", () => {
    const usd = rowsOf("usd-sales-regions").map((r) => regionDayOf(r));
    const dzd = rowsOf("dzd-leads-regions").map((r) => regionDayOf(r));
    expect(usd.every(Boolean) && dzd.every(Boolean)).toBe(true);
    expect(usd.reduce((s, r) => s + r!.spendMicros, 0)).toBe(toMicros(LIFETIME.usdSales.spend));
    // Meta shares a day's spend between regions to six decimals: the shares
    // add up to the total within a fraction of a cent (here 4 micro-dinars over).
    expect(dzd.reduce((s, r) => s + r!.spendMicros, 0)).toBe(toMicros(LIFETIME.dzdLeads.spend)! + 4);
    expect(dzd.some((r) => r!.spendMicros % 10_000 !== 0)).toBe(true);
  });

  it("refuses a row without a region or over several days", () => {
    const good = { account_id: "1", campaign_id: "2", date_start: "2026-11-01", date_stop: "2026-11-01", region: "Oran Province", spend: "0.5" };
    expect(regionDayOf(good)?.region).toBe("Oran Province");
    expect(regionDayOf({ ...good, region: " " })).toBeNull();
    expect(regionDayOf({ ...good, date_stop: "2026-11-03" })).toBeNull();
    expect(regionDayOf({ ...good, campaign_id: "x" })).toBeNull();
  });
});

describe("placementDayOf on the real sales account", () => {
  const rows = rowsOf("usd-sales-placements").map(placementDayOf);

  it("reads every row, and the placements add up to Meta's whole spend and impressions", () => {
    expect(rows.every((r) => r !== null)).toBe(true);
    expect(rows.reduce((s, r) => s + r!.spendMicros, 0)).toBe(toMicros(LIFETIME.usdSales.spend)! + 1);
    expect(rows.reduce((s, r) => s + r!.impressions, 0)).toBe(LIFETIME.usdSales.impressions);
    expect(rows.reduce((s, r) => s + r!.purchases, 0)).toBe(LIFETIME.usdSales.purchases);
    expect([...new Set(rows.map((r) => r!.publisherPlatform))]).toEqual(expect.arrayContaining(["facebook", "instagram"]));
  });

  it("keeps Meta's names and ids as written, one ad set and day per row", () => {
    const row = rows.find((r) => r!.platformPosition === "feed")!;
    expect(row).toMatchObject({ accountId: "9000000000000001", currency: "USD", publisherPlatform: expect.stringMatching(/^(facebook|instagram)$/) });
    expect(row.adsetId).toMatch(/^\d+$/);
  });

  it("refuses a row without its ad set, day or placement", () => {
    const good = rowsOf("usd-sales-placements")[0]!;
    expect(placementDayOf({ ...good, adset_id: undefined })).toBeNull();
    expect(placementDayOf({ ...good, platform_position: "" })).toBeNull();
    expect(placementDayOf({ ...good, publisher_platform: "Face book" })).toBeNull();
    expect(placementDayOf({ ...good, date_stop: "2099-01-01" })).toBeNull();
  });
});

describe("assetDayOf on the real sales account", () => {
  const media = rowsOf("usd-sales-media").map((row) => assetDayOf("media", row));
  const titles = rowsOf("usd-sales-titles").map((row) => assetDayOf("titles", row));

  it("reads videos and images, one key per video in every ad that shows it", () => {
    expect(media.every((r) => r !== null)).toBe(true);
    const kinds = new Set(media.map((r) => r!.asset.kind));
    expect(kinds).toEqual(new Set(["video", "image"]));
    const video = media.find((r) => r!.asset.kind === "video")!;
    expect(video.asset).toMatchObject({ key: expect.stringMatching(/^video:\d+$/), name: "Video 1", text: null, thumbnailUrl: expect.stringMatching(/^https:\/\//) });
    expect(media.find((r) => r!.asset.kind === "image")!.asset.key).toMatch(/^image:fakehash\d+$/);
  });

  it("splits only part of the spend: Meta does not split every ad", () => {
    const split = media.reduce((s, r) => s + r!.spendMicros, 0);
    expect(split).toBe(34_600_000);
    expect(split).toBeLessThan(toMicros(LIFETIME.usdSales.spend)!);
  });

  it("reads headlines by their words", () => {
    expect(titles.every((r) => r !== null && r.asset.kind === "title" && r.asset.text !== null && r.asset.key.startsWith("title:"))).toBe(true);
  });

  it("counts Meta's purchases and 3-second views from the row", () => {
    const row = assetDayOf("media", {
      account_id: "1", campaign_id: "2", adset_id: "3", ad_id: "4", date_start: "2026-11-17", date_stop: "2026-11-17", spend: "1545.0708", impressions: "7649", inline_link_clicks: "417",
      actions: [{ action_type: "omni_purchase", value: "99" }, { action_type: META_RESULTS.purchases, value: "21" }, { action_type: "video_view", value: "2600" }],
      media_asset: { asset_type: "video_asset", video_id: "1495221962704083", video_name: "Once your baby can stand.mp4", thumbnail_url: "https://scontent.example/t.jpg" },
    });
    expect(row).toMatchObject({ spendMicros: 1_545_070_800, impressions: 7649, linkClicks: 417, purchases: 21, video3sViews: 2600, asset: { key: "video:1495221962704083", kind: "video" } });
  });

  it("knows no asset it cannot name", () => {
    expect(assetOf("media", { asset_type: "carousel_asset", id: "1" })).toBeNull();
    expect(assetOf("media", { asset_type: "video_asset" })).toBeNull();
    expect(assetOf("titles", { text: "  ", id: "1" })).toBeNull();
    expect(assetOf("bodies", { text: "Words", id: "a b" })).toBeNull();
    expect(assetOf("media", { asset_type: "image_asset", hash: "abc", url: "http://not-https" })?.thumbnailUrl).toBeNull();
  });
});

describe("the split fields asked", () => {
  it("are fields Meta knows: a field it does not refuses the whole call", () => {
    expect(PLACEMENT_DAY_FIELDS).toEqual(["account_id", "account_currency", "campaign_id", "adset_id", "date_start", "date_stop", "spend", "impressions", "inline_link_clicks", "actions"]);
    expect(ASSET_DAY_FIELDS).toEqual(["account_id", "account_currency", "campaign_id", "adset_id", "ad_id", "date_start", "date_stop", "spend", "impressions", "inline_link_clicks", "actions"]);
  });
});
