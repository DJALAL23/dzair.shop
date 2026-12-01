/**
 * Migration 0092 on real D1: placements and creatives. Every day already
 * read stays as it was, the three new tables start empty, and the only
 * change to an existing row is the cleared marker that makes the next sync
 * read the last 28 days again.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestD1, type TestD1 } from "@/test-utils/d1";

let d1: TestD1;
const T = "2026-11-18T08:00:00.000Z";
const run = (sql: string, ...binds: unknown[]) => d1.raw.prepare(sql).bind(...binds).run();
const rows = async (sql: string) => (await d1.raw.prepare(sql).all()).results;
let before: { accounts: Record<string, unknown>[]; daily: unknown[]; regions: unknown[]; rates: unknown[] };

beforeAll(async () => {
  d1 = await createTestD1({ before: "0092_ad_placements_and_creatives.sql" });
  await run(
    "INSERT INTO marketing_accounts (platform, account_id, name, currency, timezone_name, followed, window_synced_on, regions_synced_on, backfilled_from, created_at, updated_at) VALUES ('meta', '777', 'amina-dz', 'DZD', 'Africa/Algiers', 1, '2026-11-18', '2026-11-18', '2026-10-21', ?, ?)",
    T, T,
  );
  await run(
    "INSERT INTO marketing_daily (platform, ad_id, day, account_id, campaign_id, adset_id, currency, spend_micros, impressions, reach, clicks, link_clicks, outbound_clicks, landing_page_views, video_plays, video_3s_views, video_thruplays, video_p25, video_p50, video_p75, video_p95, video_p100, purchases, purchase_value_micros, leads, checkouts, adds_to_cart, content_views, messaging_started, fetched_at) VALUES ('meta', 'R', '2026-11-17', '777', 'c', 's', 'DZD', 1606820000, 8004, 6636, 0, 437, 0, 359, 0, 2684, 1135, 0, 0, 0, 0, 0, 21, 0, 0, 25, 0, 360, 0, ?)",
    T,
  );
  await run("INSERT INTO marketing_daily_regions (platform, campaign_id, day, region, account_id, currency, wilaya_id, spend_micros, impressions, link_clicks, fetched_at) VALUES ('meta', 'c', '2026-11-17', 'Algiers Province', '777', 'DZD', 16, 400000000, 2000, 120, ?)", T);
  await run("INSERT INTO marketing_account_rates (id, platform, account_id, valid_from, charged_micros, paid_centimes, created_at) VALUES ('r', 'meta', '777', '2026-11-16', 1000000000, 187320, ?)", T);
  before = {
    accounts: (await rows("SELECT * FROM marketing_accounts")) as Record<string, unknown>[],
    daily: await rows("SELECT * FROM marketing_daily"),
    regions: await rows("SELECT * FROM marketing_daily_regions"),
    rates: await rows("SELECT * FROM marketing_account_rates"),
  };
  await d1.applyRemaining();
}, 120_000);

afterAll(async () => {
  await d1?.dispose();
});

describe("migration 0092: placements and creatives", () => {
  it("keeps every day already read, the Real Cost and the account, only its regions marker cleared", async () => {
    expect(await rows("SELECT * FROM marketing_daily")).toEqual(before.daily);
    expect(await rows("SELECT * FROM marketing_daily_regions")).toEqual(before.regions);
    expect(await rows("SELECT * FROM marketing_account_rates")).toEqual(before.rates);
    expect(await rows("SELECT * FROM marketing_accounts")).toEqual(before.accounts.map((account) => ({ ...account, regions_synced_on: null })));
  });

  it("starts the three new tables empty", async () => {
    for (const table of ["marketing_daily_placements", "marketing_assets", "marketing_daily_assets"]) expect(await rows(`SELECT * FROM ${table}`)).toEqual([]);
  });

  it("keeps one placement row per ad set, day and placement, and no negative number", async () => {
    const placement = (position: string, spend: number) =>
      run("INSERT INTO marketing_daily_placements (platform, adset_id, day, publisher_platform, platform_position, account_id, campaign_id, currency, spend_micros, impressions, link_clicks, purchases, fetched_at) VALUES ('meta', 's', '2026-11-17', 'facebook', ?, '777', 'c', 'DZD', ?, 0, 0, 0, ?)", position, spend, T);
    await placement("feed", 469_320_000);
    await placement("facebook_reels", 1_117_590_000);
    await expect(placement("feed", 1)).rejects.toThrow(/UNIQUE|PRIMARY/);
    await expect(placement("facebook_stories", -1)).rejects.toThrow(/CHECK/);
  });

  it("knows four kinds of asset, one row per ad, day and asset", async () => {
    const asset = (key: string, kind: string) => run("INSERT INTO marketing_assets (platform, account_id, asset_key, kind, first_seen_at, last_seen_at) VALUES ('meta', '777', ?, ?, ?, ?)", key, kind, T, T);
    for (const [key, kind] of [["video:1495221962704083", "video"], ["image:2004a8ed", "image"], ["title:285933", "title"], ["body:285934", "body"]]) await asset(key, kind);
    await expect(asset("audio:1", "audio")).rejects.toThrow(/CHECK/);
    const day = (key: string) =>
      run("INSERT INTO marketing_daily_assets (platform, ad_id, day, asset_key, kind, account_id, campaign_id, adset_id, currency, spend_micros, impressions, link_clicks, purchases, video_3s_views, fetched_at) VALUES ('meta', 'R', '2026-11-17', ?, 'video', '777', 'c', 's', 'DZD', 1, 1, 0, 0, 0, ?)", key, T);
    await day("video:1495221962704083");
    await expect(day("video:1495221962704083")).rejects.toThrow(/UNIQUE|PRIMARY/);
  });
});
