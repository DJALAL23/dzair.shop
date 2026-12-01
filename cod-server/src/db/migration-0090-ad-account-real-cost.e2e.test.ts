/**
 * Migration 0090 on real D1: an ad account's Real Cost. Every existing row
 * stays as it was and the new table starts empty; both amounts are above
 * zero; an account has one Real Cost per day.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestD1, type TestD1 } from "@/test-utils/d1";

let d1: TestD1;
const T = "2026-11-16T08:00:00.000Z";
const run = (sql: string, ...binds: unknown[]) => d1.raw.prepare(sql).bind(...binds).run();
const rows = async (sql: string) => (await d1.raw.prepare(sql).all()).results;
const rate = (id: string, over: { validFrom?: string; charged?: number; paid?: number } = {}) =>
  run(
    "INSERT INTO marketing_account_rates (id, platform, account_id, valid_from, charged_micros, paid_centimes, created_at) VALUES (?, 'meta', '777', ?, ?, ?, ?)",
    id, over.validFrom ?? "2026-11-16", over.charged ?? 1_000_000_000, over.paid ?? 187_320, T,
  );
let before: { accounts: unknown[]; daily: unknown[] };

beforeAll(async () => {
  d1 = await createTestD1({ before: "0090_ad_account_real_cost.sql" });
  await run("INSERT INTO marketing_accounts (platform, account_id, name, currency, timezone_name, followed, created_at, updated_at) VALUES ('meta', '777', 'amina-dz', 'DZD', 'Africa/Algiers', 1, ?, ?)", T, T);
  await run(
    "INSERT INTO marketing_daily (platform, ad_id, day, account_id, campaign_id, adset_id, currency, spend_micros, impressions, reach, clicks, link_clicks, outbound_clicks, landing_page_views, video_plays, video_3s_views, video_thruplays, video_p25, video_p50, video_p75, video_p95, video_p100, purchases, purchase_value_micros, leads, checkouts, adds_to_cart, content_views, messaging_started, fetched_at) VALUES ('meta', 'R', '2026-11-16', '777', 'c', 's', 'DZD', 1000000000, 500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ?)",
    T,
  );
  before = { accounts: await rows("SELECT * FROM marketing_accounts"), daily: await rows("SELECT * FROM marketing_daily") };
  await d1.applyRemaining();
}, 120_000);

afterAll(async () => {
  await d1?.dispose();
});

describe("migration 0090: an ad account's Real Cost", () => {
  it("keeps every existing row and starts empty", async () => {
    expect(await rows("SELECT * FROM marketing_accounts")).toEqual(before.accounts);
    expect(await rows("SELECT * FROM marketing_daily")).toEqual(before.daily);
    expect(await rows("SELECT * FROM marketing_account_rates")).toEqual([]);
  });

  it("refuses an amount of zero or less, and a second Real Cost for the same account and day", async () => {
    await rate("r1");
    await expect(rate("r2", { validFrom: "2026-11-17", charged: 0 })).rejects.toThrow(/CHECK/);
    await expect(rate("r3", { validFrom: "2026-11-17", paid: -1 })).rejects.toThrow(/CHECK/);
    await expect(rate("r4")).rejects.toThrow(/UNIQUE/);
    await rate("r5", { validFrom: "2026-11-20" });
    expect((await rows("SELECT id FROM marketing_account_rates ORDER BY valid_from")).map((r) => (r as { id: string }).id)).toEqual(["r1", "r5"]);
  });
});
