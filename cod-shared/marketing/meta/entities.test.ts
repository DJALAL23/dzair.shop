import { describe, expect, it } from "vitest";
import { AD_FIELDS, ALL_STATUSES_FILTER, displayName, metaTime, objectOf, thumbnailExpiry, type MarketingObject } from "./entities";
import { adDayOf } from "./insights";
import { rowsOf } from "./fixtures";

const objects = (level: "campaign" | "adset" | "ad", name: string) => rowsOf(name).map((row) => objectOf(level, row));

describe("objectOf on the real accounts", () => {
  for (const account of ["usd-sales", "dzd-leads"]) {
    it(`keeps every campaign, ad set and ad of the ${account} account, tied together`, () => {
      const campaigns = objects("campaign", `${account}-campaigns`);
      const adsets = objects("adset", `${account}-adsets`);
      const ads = objects("ad", `${account}-ads`);
      for (const list of [campaigns, adsets, ads]) expect(list.every(Boolean)).toBe(true);
      const campaignIds = new Set(campaigns.map((c) => c!.id));
      const adsetIds = new Set(adsets.map((s) => s!.id));
      expect(adsets.every((s) => campaignIds.has(s!.campaignId!))).toBe(true);
      expect(ads.every((a) => adsetIds.has(a!.adsetId!) && campaignIds.has(a!.campaignId!))).toBe(true);
      // Archived campaigns are listed too: the days they spent have a parent.
      const statuses = new Set(campaigns.map((c) => c!.effectiveStatus));
      expect(statuses.has("ARCHIVED")).toBe(true);
    });

    it(`has a known ad for every ad that ever spent on the ${account} account`, () => {
      const ads = new Set(objects("ad", `${account}-ads`).map((a) => a!.id));
      const spent = rowsOf(`${account}-ad-days`).map((row) => adDayOf(row)!).filter((d) => d.spendMicros > 0);
      expect(spent.every((d) => ads.has(d.adId))).toBe(true);
    });
  }

  it("reads what an ad set optimises for and how Meta credits it", () => {
    const adset = objects("adset", "usd-sales-adsets")[0] as MarketingObject;
    expect(adset.optimizationGoal).toBe("OFFSITE_CONVERSIONS");
    expect(adset.promotedEvent).toBe("PURCHASE");
    expect(adset.promotedPixelId).toMatch(/^\d+$/);
    expect(JSON.parse(adset.attributionSpec!)).toContainEqual({ event_type: "CLICK_THROUGH", window_days: 7 });
  });

  it("reads a video ad's picture, its expiry and its link", () => {
    const ads = objects("ad", "usd-sales-ads") as MarketingObject[];
    const video = ads.find((a) => a.creativeType === "VIDEO" && a.link)!;
    expect(video.videoId).toMatch(/^\d+$/);
    expect(video.link).toMatch(/^https:\/\/shop\.example\/lp\//);
    expect(video.thumbnailUrl).toMatch(/^https:\/\//);
    expect(new URL(video.thumbnailUrl!).searchParams.get("stp")).toContain("p320x320");
    expect(video.thumbnailExpiresAt).toMatch(/^2026-11-\d{2}T/);
    expect(ads.filter((a) => a.creativeType === "VIDEO").length).toBe(18);
  });
});

describe("objectOf: what it refuses", () => {
  it("needs an id, an account, and the parents of its level", () => {
    expect(objectOf("campaign", { id: "1", account_id: "9" })?.campaignId).toBe("1");
    expect(objectOf("campaign", { id: "1" })).toBeNull();
    expect(objectOf("adset", { id: "2", account_id: "9" })).toBeNull();
    expect(objectOf("adset", { id: "2", account_id: "9", campaign_id: "1" })?.adsetId).toBe("2");
    expect(objectOf("ad", { id: "3", account_id: "9", campaign_id: "1" })).toBeNull();
    expect(objectOf("ad", { id: "x", account_id: "9", campaign_id: "1", adset_id: "2" })).toBeNull();
  });

  it("keeps only https links and pictures", () => {
    const ad = objectOf("ad", {
      id: "3", account_id: "9", campaign_id: "1", adset_id: "2",
      creative: { id: "4", thumbnail_url: "javascript:alert(1)", object_story_spec: { link_data: { link: "http://plain.example/x" } } },
    })!;
    expect(ad.thumbnailUrl).toBeNull();
    expect(ad.link).toBeNull();
    expect(ad.creativeId).toBe("4");
  });
});

describe("thumbnailExpiry", () => {
  it("reads Meta's hexadecimal expiry", () => {
    expect(thumbnailExpiry("https://scontent.example.fbcdn.net/v/a.jpg?oe=6AFFF321")).toBe("2026-11-20T07:13:37.000Z");
    expect(thumbnailExpiry("https://x.example/a.jpg")).toBeNull();
    expect(thumbnailExpiry("https://x.example/a.jpg?oe=zz")).toBeNull();
    expect(thumbnailExpiry("not a url")).toBeNull();
    expect(thumbnailExpiry(null)).toBeNull();
  });
});

describe("metaTime", () => {
  it("reads Meta's offsets", () => {
    expect(metaTime("2026-08-18T14:47:14+0100")).toBe("2026-08-18T13:47:14.000Z");
    expect(metaTime("2017-04-04T15:11:30-0700")).toBe("2017-04-04T22:11:30.000Z");
    expect(metaTime("2026-10-17T21:50:09+0000")).toBe("2026-10-17T21:50:09.000Z");
    expect(metaTime("soon")).toBeNull();
    expect(metaTime(5)).toBeNull();
  });
});

describe("displayName", () => {
  it("drops the invisible direction marks Meta's names carry", () => {
    expect(displayName("\u200eالتاست\u200e - Copy")).toBe("التاست - Copy");
    expect(displayName("ADSET 03  التفاعل")).toBe("ADSET 03 التفاعل");
    expect(displayName("Ad 01")).toBe("Ad 01");
  });
});

describe("the ad fields asked", () => {
  it("ask Meta for a picture big enough to see", () => {
    expect(AD_FIELDS.at(-1)).toMatch(/^creative\.thumbnail_width\(320\)\.thumbnail_height\(320\)\{/);
  });
});

describe("the status filter every list is asked with", () => {
  it("asks for archived and deleted objects too: Meta's lists leave them out otherwise", () => {
    expect(ALL_STATUSES_FILTER).toEqual([
      {
        field: "effective_status",
        operator: "IN",
        value: ["ACTIVE", "PAUSED", "DELETED", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO", "CAMPAIGN_PAUSED", "ARCHIVED", "ADSET_PAUSED", "IN_PROCESS", "WITH_ISSUES"],
      },
    ]);
  });
});
