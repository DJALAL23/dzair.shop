/**
 * Syncing Meta ad accounts on real D1, against a fake Graph that answers
 * with real recorded answers (a USD sales account with video ads, a DZD lead
 * account). What the store keeps must add up to Meta's own lifetime totals,
 * however the work is cut by the budget, Meta's limits or its refusals, and
 * reading again writes only what changed.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestD1, type TestD1 } from "@/test-utils/d1";
import { graphClient } from "../../../cod-shared/marketing/meta/graph";
import { checkToken } from "../../../cod-shared/marketing/meta/connect";
import { fakeGraph, FAKE_ACCOUNTS } from "../../../cod-shared/marketing/meta/fake-graph";
import { LIFETIME, recording } from "../../../cod-shared/marketing/meta/fixtures";
import { toMicros } from "../../../cod-shared/marketing/meta/insights";
import { syncAccount, type SyncResult } from "../../../cod-shared/marketing/meta-sync";
import { accountsDue, createConnection, deleteConnection, getAccount, getConnection, listAccounts, setFollowed } from "../../../cod-shared/marketing/queries";

const TOKEN = "EAAfake-test-token";
let d1: TestD1;
const all = async <R = Record<string, unknown>>(sql: string, ...binds: unknown[]) => (await d1.raw.prepare(sql).bind(...binds).all<R>()).results;
const one = async <R = Record<string, unknown>>(sql: string, ...binds: unknown[]) => (await all<R>(sql, ...binds))[0];

const USD = FAKE_ACCOUNTS.usdSales;
const DZD = FAKE_ACCOUNTS.dzdLeads;
/** The day after the USD account's last recorded day, 10:00 UTC. */
const USD_NOW = new Date("2026-10-24T10:00:00.000Z");
const DZD_NOW = new Date("2026-06-07T10:00:00.000Z");

async function connect(id: string, fake = fakeGraph({ token: TOKEN })) {
  const check = await checkToken(graphClient({ token: TOKEN, fetch: fake.fetch }), TOKEN);
  await createConnection(d1.db, { id, label: id, token: TOKEN, createdBy: null, check, now: "2026-06-01T00:00:00.000Z" });
  return check;
}

/** Syncs an account run after run, as the hourly schedule would, until nothing is left. */
async function syncUntilDone(accountId: string, now: Date, options: { fake?: ReturnType<typeof fakeGraph>; callsPerRun?: number; maxRuns?: number } = {}) {
  const fake = options.fake ?? fakeGraph({ token: TOKEN });
  const runs: SyncResult[] = [];
  for (let i = 0; i < (options.maxRuns ?? 40); i++) {
    const account = (await getAccount(d1.db, accountId))!;
    let left = options.callsPerRun ?? Number.POSITIVE_INFINITY;
    const result = await syncAccount({ db: d1.db, client: graphClient({ token: TOKEN, fetch: fake.fetch }), account, connectionId: account.connectionId!, cause: "schedule", now, canCall: () => left-- > 0 });
    runs.push(result);
    if (result.outcome !== "partial") break;
  }
  return { runs, fake };
}

/** What the splits kept for an account: by placement, and by video or image, headline and primary text. */
const splitSums = async (accountId: string) => ({
  placements: await one<{ spend: number; impressions: number; duplicates: number }>(
    "SELECT sum(spend_micros) AS spend, sum(impressions) AS impressions, count(*) - count(DISTINCT adset_id || day || publisher_platform || platform_position) AS duplicates FROM marketing_daily_placements WHERE account_id = ?",
    accountId,
  ),
  assets: await all<{ kind: string; spend: number; rows: number }>("SELECT kind, sum(spend_micros) AS spend, count(*) AS rows FROM marketing_daily_assets WHERE account_id = ? GROUP BY kind ORDER BY kind", accountId),
  known: await all<{ kind: string; n: number; named: number }>("SELECT kind, count(*) AS n, sum(name IS NOT NULL OR text IS NOT NULL) AS named FROM marketing_assets WHERE account_id = ? GROUP BY kind ORDER BY kind", accountId),
});

const accountSums = (accountId: string) =>
  one<{ rows: number; spend: number; impressions: number; clicks: number; links: number; purchases: number; leads: number; v3: number; thru: number; duplicates: number }>(
    `SELECT count(*) AS rows, sum(spend_micros) AS spend, sum(impressions) AS impressions, sum(clicks) AS clicks, sum(link_clicks) AS links,
            sum(purchases) AS purchases, sum(leads) AS leads, sum(video_3s_views) AS v3, sum(video_thruplays) AS thru,
            count(*) - count(DISTINCT ad_id || day) AS duplicates
       FROM marketing_daily WHERE platform = 'meta' AND account_id = ?`,
    accountId,
  );

beforeAll(async () => {
  d1 = await createTestD1();
}, 120_000);

afterAll(async () => {
  await d1?.dispose();
});

beforeEach(async () => {
  for (const table of ["marketing_daily", "marketing_daily_regions", "marketing_daily_placements", "marketing_daily_assets", "marketing_assets", "marketing_objects", "marketing_sync_runs", "marketing_accounts", "marketing_connections"]) await d1.raw.prepare(`DELETE FROM ${table}`).run();
});

describe("checkToken", () => {
  it("reads who the token is for, what it may do, its expiry and every ad account it opens", async () => {
    const fake = fakeGraph({ token: TOKEN, pageSize: 5, debug: { type: "USER", expires_at: 1794780000, data_access_expires_at: 1802549765 } });
    const check = await checkToken(graphClient({ token: TOKEN, fetch: fake.fetch }), TOKEN);
    expect(check).toMatchObject({ subjectId: "9100000000000001", tokenType: "USER", canReadAds: true, expiryKnown: true, expiresAt: "2026-11-15T22:00:00.000Z", dataAccessExpiresAt: "2027-02-13T20:16:05.000Z" });
    expect(check.accounts).toHaveLength(recording("adaccounts").pages[0].body.data.length);
    expect(new Set(check.accounts.map((a) => a.currency))).toEqual(new Set(["DZD", "USD", "EUR", "INR"]));
    expect(check.accounts.find((a) => a.accountId === USD)).toMatchObject({ currency: "USD" });
    expect(check.accounts.find((a) => a.accountId === DZD)).toMatchObject({ currency: "DZD", timezoneName: "Africa/Algiers" });
    // The token never rode a URL: debug_token was asked by POST, with the token in the body.
    for (const call of fake.calls) if (call.path !== "debug_token") expect(String(call.params)).not.toContain(TOKEN);
    const debug = fake.calls.find((c) => c.path === "debug_token")!;
    expect(debug.method).toBe("POST");
    expect(debug.params.get("input_token")).toBe(TOKEN);
  });

  it("says a system-user token never expires, and leaves the expiry unknown when Meta will not say", async () => {
    const never = await checkToken(graphClient({ token: TOKEN, fetch: fakeGraph({ token: TOKEN, debug: { type: "SYSTEM_USER", expires_at: 0, data_access_expires_at: 0 } }).fetch }), TOKEN);
    expect(never).toMatchObject({ tokenType: "SYSTEM_USER", expiryKnown: true, expiresAt: null });
    const unknown = await checkToken(graphClient({ token: TOKEN, fetch: fakeGraph({ token: TOKEN, debug: null }).fetch }), TOKEN);
    expect(unknown).toMatchObject({ tokenType: null, expiryKnown: false, expiresAt: null });
  });

  it("refuses a token Meta refuses when asked what it is", async () => {
    const fake = fakeGraph({ token: TOKEN, fault: (call) => (call.path === "debug_token" ? { status: 400, headers: {}, body: { error: { message: "Error validating access token: Session has expired", code: 190, error_subcode: 463 } } } : null) });
    await expect(checkToken(graphClient({ token: TOKEN, fetch: fake.fetch }), TOKEN)).rejects.toMatchObject({ kind: "token" });
  });

  it("refuses a token Meta refuses, and sees one without the right to read ads", async () => {
    await expect(checkToken(graphClient({ token: "wrong", fetch: fakeGraph({ token: TOKEN }).fetch }), "wrong")).rejects.toMatchObject({ kind: "token" });
    const noAds = await checkToken(graphClient({ token: TOKEN, fetch: fakeGraph({ token: TOKEN, scopes: ["public_profile", "pages_show_list"] }).fetch }), TOKEN);
    expect(noAds.canReadAds).toBe(false);
    const manage = await checkToken(graphClient({ token: TOKEN, fetch: fakeGraph({ token: TOKEN, scopes: ["ads_management"] }).fetch }), TOKEN);
    expect(manage.canReadAds).toBe(true);
  });
});

describe("a connection's ad accounts", () => {
  it("are added unfollowed, and following one sets where its history starts", async () => {
    await connect("k1");
    const accounts = await listAccounts(d1.db);
    expect(accounts.length).toBe(recording("adaccounts").pages[0].body.data.length);
    expect(accounts.every((a) => !a.followed && a.connectionId === "k1")).toBe(true);
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-09-01", now: "2026-10-24T01:00:00.000Z" });
    expect(await getAccount(d1.db, USD)).toMatchObject({ followed: true, backfillFrom: "2026-08-01", followedAt: "2026-10-24T00:00:00.000Z" });
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-07-01", now: "2026-10-24T02:00:00.000Z" });
    expect((await getAccount(d1.db, USD))!.backfillFrom).toBe("2026-07-01");
  });

  it("stay with a working connection, and move to a new one when theirs is broken", async () => {
    await connect("k1");
    await connect("k2");
    expect((await getAccount(d1.db, USD))!.connectionId).toBe("k1");
    await d1.raw.prepare("UPDATE marketing_connections SET status = 'broken' WHERE id = 'k1'").run();
    await connect("k3");
    expect((await getAccount(d1.db, USD))!.connectionId).toBe("k3");
  });

  it("keep every day already read when their connection is removed, and stop being followed", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    await syncUntilDone(USD, USD_NOW);
    const before = await accountSums(USD);
    expect(await deleteConnection(d1.db, "k1", "2026-10-25T00:00:00.000Z")).toBe(true);
    expect(await getConnection(d1.db, "k1")).toBeNull();
    expect(await getAccount(d1.db, USD)).toMatchObject({ followed: false, connectionId: null });
    expect(await accountSums(USD)).toEqual(before);
    expect(await setFollowed(d1.db, USD, { followed: true, backfillFrom: null, now: "2026-10-25T00:00:00.000Z" })).toBeNull();
    expect(await deleteConnection(d1.db, "k1", "2026-10-25T00:00:00.000Z")).toBe(false);
  });
});

/** The fixture account's splits, as Meta gave them: placements add up to its whole spend (to Meta's rounding of a split row); videos, images and texts to the part Meta splits. */
const USD_SPLITS = {
  placements: { spend: 66_320_001, impressions: 50_334, duplicates: 0 },
  assets: [
    { kind: "body", spend: 42_008_710, rows: expect.any(Number) },
    { kind: "image", spend: 21_290_000, rows: expect.any(Number) },
    { kind: "title", spend: 41_799_543, rows: expect.any(Number) },
    { kind: "video", spend: 13_310_000, rows: expect.any(Number) },
  ],
  known: [
    { kind: "body", n: 26, named: 26 },
    { kind: "image", n: 12, named: 12 },
    { kind: "title", n: 25, named: 25 },
    { kind: "video", n: 6, named: 6 },
  ],
};

describe("parseResume", () => {
  it("goes on only from a step and a read it knows", async () => {
    const { parseResume } = await import("../../../cod-shared/marketing/meta-sync");
    expect(parseResume(JSON.stringify({ step: "recent", kind: "placements", since: "2026-10-23", until: "2026-10-24", after: "7" }))).toMatchObject({ kind: "placements" });
    expect(parseResume(JSON.stringify({ step: "recent", kind: "audiences", since: "2026-10-23", until: "2026-10-24", after: "7" }))).toBeNull();
    expect(parseResume(JSON.stringify({ step: "entities", level: "ad", after: "7" }))).toMatchObject({ step: "entities" });
    expect(parseResume("{not json")).toBeNull();
  });
});

describe("syncAccount", () => {
  it("keeps the USD sales account's every day, and they add up to Meta's own lifetime totals", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    const { runs } = await syncUntilDone(USD, USD_NOW);
    expect(runs.at(-1)).toMatchObject({ outcome: "done", errorKind: null });
    expect(runs[0].steps).toEqual(["entities", "recent", "window", "regions", "backfill"]);
    const sums = await accountSums(USD);
    const life = LIFETIME.usdSales;
    expect(sums).toMatchObject({ spend: toMicros(life.spend), impressions: life.impressions, clicks: life.clicks, links: life.linkClicks, purchases: life.purchases, v3: life.videoThreeSecondViews, thru: life.videoThruPlays, duplicates: 0 });
    expect(await one("SELECT sum(spend_micros) AS spend, count(DISTINCT wilaya_id) AS wilayas, sum(wilaya_id IS NULL) AS unplaced FROM marketing_daily_regions WHERE account_id = ?", USD)).toEqual({ spend: toMicros(life.spend), wilayas: 48, unplaced: expect.any(Number) });
    expect(await all("SELECT level, count(*) AS n FROM marketing_objects WHERE account_id = ? GROUP BY level ORDER BY level", USD)).toEqual([
      { level: "ad", n: 37 },
      { level: "adset", n: 12 },
      { level: "campaign", n: 6 },
    ]);
    // None of these ads carried the URL template: their orders cannot be tied to them.
    expect(await one("SELECT count(*) AS n FROM marketing_objects WHERE level = 'ad' AND carries_ad_id = 1")).toEqual({ n: 0 });
    expect(await getAccount(d1.db, USD)).toMatchObject({ backfilledFrom: "2026-08-01", windowSyncedOn: "2026-10-24", regionsSyncedOn: "2026-10-24", errorKind: null });
    expect(await splitSums(USD)).toEqual(USD_SPLITS);
  });

  it("keeps the DZD lead account's every day, and they add up to Meta's own lifetime totals", async () => {
    await connect("k1");
    await setFollowed(d1.db, DZD, { followed: true, backfillFrom: "2025-10-01", now: "2026-06-07T00:00:00.000Z" });
    const { runs } = await syncUntilDone(DZD, DZD_NOW);
    expect(runs.at(-1)!.outcome).toBe("done");
    const life = LIFETIME.dzdLeads;
    expect(await accountSums(DZD)).toMatchObject({ spend: toMicros(life.spend), impressions: life.impressions, clicks: life.clicks, links: life.linkClicks, leads: life.leads, v3: life.videoThreeSecondViews, duplicates: 0 });
    // Meta's region shares add up to the total within a fraction of a cent.
    const regions = await one<{ spend: number }>("SELECT sum(spend_micros) AS spend FROM marketing_daily_regions WHERE account_id = ?", DZD);
    expect(Math.abs(regions!.spend - toMicros(life.spend)!)).toBeLessThan(10_000);
  });

  it("writes nothing when Meta's numbers did not change, and exactly the day that did", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    await syncUntilDone(USD, USD_NOW);
    await d1.raw.prepare("UPDATE marketing_accounts SET window_synced_on = '2026-10-23', regions_synced_on = '2026-10-23', entities_synced_at = NULL").run();
    const again = await syncUntilDone(USD, USD_NOW);
    expect(again.runs.at(-1)!.outcome).toBe("done");
    expect(again.runs.reduce((n, r) => n + r.rowsWritten, 0)).toBe(0);
    const day = (await one<{ ad_id: string; day: string; fetched_at: string }>("SELECT ad_id, day, fetched_at FROM marketing_daily WHERE account_id = ? AND day >= '2026-09-27' AND spend_micros > 0 ORDER BY day LIMIT 1", USD))!;
    await d1.raw.prepare("UPDATE marketing_daily SET spend_micros = spend_micros + 1 WHERE ad_id = ? AND day = ?").bind(day.ad_id, day.day).run();
    await d1.raw.prepare("UPDATE marketing_accounts SET window_synced_on = '2026-10-23'").run();
    const later = new Date("2026-10-24T11:00:00.000Z");
    const fix = await syncUntilDone(USD, later);
    expect(fix.runs.reduce((n, r) => n + r.rowsWritten, 0)).toBe(1);
    expect(await accountSums(USD)).toMatchObject({ spend: toMicros(LIFETIME.usdSales.spend) });
    expect((await one<{ fetched_at: string }>("SELECT fetched_at FROM marketing_daily WHERE ad_id = ? AND day = ?", day.ad_id, day.day))!.fetched_at).toBe(later.toISOString());
  });

  it("ends with the same days however few calls each run may make", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    const fake = fakeGraph({ token: TOKEN, pageSize: 7 });
    const { runs } = await syncUntilDone(USD, USD_NOW, { fake, callsPerRun: 2, maxRuns: 200 });
    expect(runs.length).toBeGreaterThan(3);
    expect(runs.slice(0, -1).every((r) => r.outcome === "partial" && r.calls <= 2)).toBe(true);
    expect(runs.at(-1)!.outcome).toBe("done");
    expect(await accountSums(USD)).toMatchObject({ spend: toMicros(LIFETIME.usdSales.spend), purchases: LIFETIME.usdSales.purchases, duplicates: 0 });
    expect(await splitSums(USD)).toEqual(USD_SPLITS);
  });

  it("reads yesterday and today by placement and by video or image every run, headlines and texts once a day", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    const { fake } = await syncUntilDone(USD, USD_NOW);
    const asked = () => fake.calls.filter((c) => c.path.endsWith("/insights")).map((c) => `${c.params.get("level")}:${c.params.get("breakdowns") ?? "-"}:${JSON.parse(c.params.get("time_range")!).since}`);
    expect(asked()).toEqual([
      "ad:-:2026-10-23",
      "campaign:region:2026-10-23",
      "adset:publisher_platform,platform_position:2026-10-23",
      "ad:media_asset:2026-10-23",
      "ad:-:2026-09-26",
      "campaign:region:2026-09-26",
      "adset:publisher_platform,platform_position:2026-09-26",
      "ad:media_asset:2026-09-26",
      "ad:title_asset:2026-09-26",
      "ad:body_asset:2026-09-26",
    ]);
    fake.calls.length = 0;
    await syncUntilDone(USD, new Date(USD_NOW.getTime() + 3_600_000), { fake });
    expect(asked()).toEqual(["ad:-:2026-10-23", "campaign:region:2026-10-23", "adset:publisher_platform,platform_position:2026-10-23", "ad:media_asset:2026-10-23"]);
  });

  it("adds up a video Meta gives twice for one ad and day, and keeps the video once", async () => {
    const { upsertAssetDays } = await import("../../../cod-shared/marketing/queries");
    const shown = (spendMicros: number, impressions: number) => ({
      accountId: USD, campaignId: "1", adsetId: "2", adId: "3", day: "2026-10-20", currency: "USD", spendMicros, impressions, linkClicks: 1, purchases: 1, video3sViews: 10,
      asset: { key: "video:1495", kind: "video" as const, name: "Stand.mp4", text: null, thumbnailUrl: null },
    });
    await upsertAssetDays(d1.db, [shown(1_000_000, 100), shown(2_000_000, 50)], "USD", "2026-10-24T00:00:00.000Z");
    expect(await all("SELECT spend_micros AS spend, impressions, link_clicks AS links, purchases, video_3s_views AS v3 FROM marketing_daily_assets")).toEqual([{ spend: 3_000_000, impressions: 150, links: 2, purchases: 2, v3: 20 }]);
    expect(await all("SELECT asset_key AS key, name FROM marketing_assets")).toEqual([{ key: "video:1495", name: "Stand.mp4" }]);
  });

  it("stops when Meta says a limit is near, and waits what Meta says", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    const fake = fakeGraph({ token: TOKEN, usage: { "x-business-use-case-usage": JSON.stringify({ [USD]: [{ call_count: 80, estimated_time_to_regain_access: 30 }] }) } });
    const { runs } = await syncUntilDone(USD, USD_NOW, { fake, maxRuns: 1 });
    expect(runs[0]).toMatchObject({ outcome: "partial", calls: 1, maxUsagePct: 80 });
    expect((await getAccount(d1.db, USD))!.retryAfter).toBe(new Date(USD_NOW.getTime() + 30 * 60_000).toISOString());
    expect(await accountsDue(d1.db, USD_NOW.toISOString(), 10)).toEqual([]);
    expect((await accountsDue(d1.db, new Date(USD_NOW.getTime() + 31 * 60_000).toISOString(), 10)).map((a) => a.account.accountId)).toEqual([USD]);
  });

  it("marks the connection broken when Meta refuses the token, and stops syncing its accounts", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    const fake = fakeGraph({ token: "another-token" });
    const { runs } = await syncUntilDone(USD, USD_NOW, { fake, maxRuns: 1 });
    expect(runs[0]).toMatchObject({ outcome: "failed", errorKind: "token" });
    expect(await getConnection(d1.db, "k1")).toMatchObject({ status: "broken", errorKind: "token" });
    expect(await accountsDue(d1.db, USD_NOW.toISOString(), 10)).toEqual([]);
  });

  it("marks the connection broken with Meta's own words when the token expired", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    const expired = recording("error-token-expired").pages[0];
    const fake = fakeGraph({ token: TOKEN, fault: () => expired });
    const { runs } = await syncUntilDone(USD, USD_NOW, { fake, maxRuns: 1 });
    expect(runs[0]).toMatchObject({ outcome: "failed", errorKind: "token" });
    expect((await getConnection(d1.db, "k1"))!.errorMessage).toMatch(/^Error validating access token: Session has expired/);
  });

  it("waits at least fifteen minutes after a throttle or a passing trouble", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    const throttled = fakeGraph({ token: TOKEN, fault: (_c, i) => (i === 1 ? { status: 400, headers: {}, body: { error: { message: "(#17) User request limit reached", code: 17, error_subcode: 2446079 } } } : null) });
    const { runs } = await syncUntilDone(USD, USD_NOW, { fake: throttled, maxRuns: 1 });
    expect(runs[0]).toMatchObject({ outcome: "failed", errorKind: "throttled" });
    expect((await getAccount(d1.db, USD))!.retryAfter).toBe(new Date(USD_NOW.getTime() + 15 * 60_000).toISOString());
    expect(await getConnection(d1.db, "k1")).toMatchObject({ status: "ok" });
  });

  it("splits a range Meta finds too big, and still keeps every day", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    const tooBig = fakeGraph({
      token: TOKEN,
      fault: (call) => {
        const range = call.params.get("time_range");
        if (!range || call.params.get("after")) return null;
        const { since, until } = JSON.parse(range);
        const days = (Date.parse(until) - Date.parse(since)) / 86_400_000 + 1;
        return days > 10 ? { status: 500, headers: {}, body: { error: { message: "Please reduce the amount of data you're asking for, then retry your request", code: 1 } } } : null;
      },
    });
    const { runs } = await syncUntilDone(USD, USD_NOW, { fake: tooBig });
    expect(runs.at(-1)!.outcome).toBe("done");
    expect(await accountSums(USD)).toMatchObject({ spend: toMicros(LIFETIME.usdSales.spend), duplicates: 0 });
  });

  it("says an account the token can no longer see is unreachable, and tries again later", async () => {
    await connect("k1");
    await d1.raw.prepare("UPDATE marketing_accounts SET account_id = '9999999999' WHERE account_id = ?").bind(USD).run();
    await setFollowed(d1.db, "9999999999", { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    const { runs } = await syncUntilDone("9999999999", USD_NOW, { maxRuns: 1 });
    expect(runs[0]).toMatchObject({ outcome: "failed", errorKind: "transient" });
    expect(await getAccount(d1.db, "9999999999")).toMatchObject({ errorKind: "transient", retryAfter: new Date(USD_NOW.getTime() + 15 * 60_000).toISOString() });
  });

  it("never asks Meta for days beyond what it keeps", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2020-01-01", now: "2026-10-24T00:00:00.000Z" });
    const fake = fakeGraph({ token: TOKEN });
    const { runs } = await syncUntilDone(USD, USD_NOW, { fake });
    expect(runs.at(-1)!.outcome).toBe("done");
    const earliest = fake.calls.map((c) => c.params.get("time_range")).filter(Boolean).map((r) => JSON.parse(r!).since as string).sort()[0];
    expect(earliest >= "2023-09-26").toBe(true);
    expect((await getAccount(d1.db, USD))!.backfilledFrom).toBe(earliest);
  });

  it("takes the longest-unsynced followed accounts first, through working connections only", async () => {
    await connect("k1");
    for (const id of [USD, DZD]) await setFollowed(d1.db, id, { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    await d1.raw.prepare("UPDATE marketing_accounts SET recent_synced_at = '2026-10-24T09:00:00.000Z' WHERE account_id = ?").bind(USD).run();
    await d1.raw.prepare("UPDATE marketing_accounts SET recent_synced_at = '2026-10-24T08:00:00.000Z' WHERE account_id = ?").bind(DZD).run();
    expect((await accountsDue(d1.db, USD_NOW.toISOString(), 10)).map((a) => a.account.accountId)).toEqual([DZD, USD]);
    await d1.raw.prepare("UPDATE marketing_accounts SET recent_synced_at = NULL WHERE account_id = ?").bind(USD).run();
    expect((await accountsDue(d1.db, USD_NOW.toISOString(), 1)).map((a) => a.account.accountId)).toEqual([USD]);
    await setFollowed(d1.db, USD, { followed: false, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    expect((await accountsDue(d1.db, USD_NOW.toISOString(), 10)).map((a) => a.account.accountId)).toEqual([DZD]);
  });

  it("reads the ads again after six hours, not before", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    await syncUntilDone(USD, USD_NOW);
    const at = (hours: number) => new Date(USD_NOW.getTime() + hours * 3_600_000);
    expect((await syncUntilDone(USD, at(5))).runs[0].steps).not.toContain("entities");
    expect((await syncUntilDone(USD, at(6))).runs[0].steps).toContain("entities");
  });

  it("keeps only the rows of the account it asked for", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    const stray = { account_id: "123456", campaign_id: "1", adset_id: "2", ad_id: "3", date_start: "2026-10-23", date_stop: "2026-10-23", spend: "9", region: "Oran Province" };
    const fake = fakeGraph({ token: TOKEN, fault: (call) => (call.path.endsWith("/insights") ? { status: 200, headers: {}, body: { data: [stray] } } : null) });
    await syncUntilDone(USD, USD_NOW, { fake });
    expect(await one("SELECT count(*) AS n FROM marketing_daily WHERE account_id = '123456'")).toEqual({ n: 0 });
    expect(await one("SELECT count(*) AS n FROM marketing_daily_regions WHERE account_id = '123456'")).toEqual({ n: 0 });
  });

  it("reads the last 28 days again even without a history to fill, and says the history is done", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-10-14", now: "2026-10-24T00:00:00.000Z" });
    await syncUntilDone(USD, USD_NOW);
    const recorded = recording("usd-sales-ad-days").pages.flatMap((p) => p.body.data).filter((r: { date_start: string }) => r.date_start >= "2026-09-26" && r.date_start <= "2026-10-24").length;
    expect(recorded).toBeGreaterThan(0);
    expect(await one("SELECT count(*) AS n FROM marketing_daily WHERE day BETWEEN '2026-09-26' AND '2026-10-24'")).toEqual({ n: recorded });
    expect(await one("SELECT count(*) AS n FROM marketing_daily WHERE day < '2026-09-26'")).toEqual({ n: 0 });
    // The days asked for were inside the window: the history counts as read.
    expect((await getAccount(d1.db, USD))!.backfilledFrom).toBe("2026-09-26");
  });

  it("goes on through the ads from where the last run stopped, even when they are not due", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    await syncUntilDone(USD, USD_NOW);
    await d1.raw.prepare("UPDATE marketing_accounts SET resume_json = ? WHERE account_id = ?").bind(JSON.stringify({ step: "entities", level: "ad", after: "7" }), USD).run();
    const fake = fakeGraph({ token: TOKEN, pageSize: 7 });
    const { runs } = await syncUntilDone(USD, new Date(USD_NOW.getTime() + 3_600_000), { fake });
    expect(runs[0].steps[0]).toBe("entities");
    const lists = fake.calls.filter((c) => /\/(campaigns|adsets|ads)$/.test(c.path));
    expect(lists[0]).toMatchObject({ path: `act_${USD}/ads` });
    expect(lists[0].params.get("after")).toBe("7");
    expect((await getAccount(d1.db, USD))!.resumeJson).toBeNull();
  });

  it("splits a range Meta finds too big in halves", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: null, now: "2026-10-24T00:00:00.000Z" });
    const asked: string[] = [];
    const tooBig = fakeGraph({
      token: TOKEN,
      fault: (call) => {
        const range = call.params.get("time_range");
        if (!range || call.params.get("breakdowns")) return null;
        asked.push(range);
        const { since, until } = JSON.parse(range);
        return since === "2026-09-26" && until === "2026-10-22" ? { status: 400, headers: {}, body: { error: { message: "too much", code: 100, error_subcode: 1487534 } } } : null;
      },
    });
    await syncUntilDone(USD, USD_NOW, { fake: tooBig });
    expect(asked).toContain(JSON.stringify({ since: "2026-09-26", until: "2026-10-09" }));
    expect(asked).toContain(JSON.stringify({ since: "2026-10-10", until: "2026-10-22" }));
  });

  it("reads the ads again on the next run when an ad that spent is not known, and only for recent days", async () => {
    await connect("k1");
    await setFollowed(d1.db, USD, { followed: true, backfillFrom: "2026-08-01", now: "2026-10-24T00:00:00.000Z" });
    await syncUntilDone(USD, USD_NOW);
    const later = new Date(USD_NOW.getTime() + 3_600_000);
    const old = (await one<{ ad_id: string }>("SELECT ad_id FROM marketing_daily WHERE account_id = ? GROUP BY ad_id HAVING max(day) < '2026-10-23' LIMIT 1", USD))!;
    await d1.raw.prepare("DELETE FROM marketing_objects WHERE object_id = ?").bind(old.ad_id).run();
    await syncUntilDone(USD, later);
    expect((await getAccount(d1.db, USD))!.entitiesSyncedAt).not.toBeNull();
    const recent = await one<{ ad_id: string }>("SELECT ad_id FROM marketing_daily WHERE account_id = ? AND day >= '2026-10-23' LIMIT 1", USD);
    expect(recent).toBeTruthy();
    await d1.raw.prepare("DELETE FROM marketing_objects WHERE object_id = ?").bind(recent!.ad_id).run();
    await syncUntilDone(USD, new Date(later.getTime() + 60_000));
    expect((await getAccount(d1.db, USD))!.entitiesSyncedAt).toBeNull();
  });
});
