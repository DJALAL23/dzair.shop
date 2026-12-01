import { describe, expect, it } from "vitest";
import { carriesAdId, META_URL_TEMPLATE } from "./url-template";
import { capturedAttributionRow } from "../../attribution/resolve";
import { parseTouch } from "../../attribution/touch";

describe("carriesAdId", () => {
  it("finds the ad id in the template Wocart gives", () => {
    expect(carriesAdId(META_URL_TEMPLATE, null)).toBe(true);
  });

  it("finds it in the URL parameters or in the link, and only as utm_content", () => {
    expect(carriesAdId("utm_source=fb&utm_content={{ad.id}}", null)).toBe(true);
    expect(carriesAdId("utm_content=%7B%7Bad.id%7D%7D", null)).toBe(true);
    expect(carriesAdId(null, "https://shop.example/lp/x?utm_content={{ad.id}}#top")).toBe(true);
    expect(carriesAdId("utm_campaign={{ad.id}}", null)).toBe(false);
    expect(carriesAdId("utm_content={{ad.name}}", null)).toBe(false);
    expect(carriesAdId("utm_content=123456", null)).toBe(false);
    expect(carriesAdId(null, "https://shop.example/lp/x")).toBe(false);
    expect(carriesAdId(null, null)).toBe(false);
    expect(carriesAdId("", "")).toBe(false);
  });
});

describe("the template, as Meta fills it on a click", () => {
  it("is captured by the storefront as the ad, the ad set and the campaign", () => {
    const filled = META_URL_TEMPLATE.replace("{{campaign.id}}", "120001")
      .replace("{{adset.id}}", "120002")
      .replace("{{ad.id}}", "120003")
      .replace("{{campaign.name}}", "Robe")
      .replace("{{ad.name}}", "Video 1")
      .replace("{{placement}}", "Instagram_Reels")
      .replace("{{site_source_name}}", "ig");
    const now = "2026-11-15T10:00:00.000Z";
    const touch = parseTouch({ at: "2026-11-15T09:58:00.000Z", params: Object.fromEntries(new URLSearchParams(filled)), path: "/lp/robe", ref: "l.facebook.com" }, new Date(now))!;
    const row = capturedAttributionRow("o1", { first: touch, last: touch, source: null, visit: touch }, { now })!;
    expect(row).toMatchObject({ campaignId: "120001", adsetId: "120002", adId: "120003", placement: "Instagram_Reels", channel: "paid_social" });
  });
});
