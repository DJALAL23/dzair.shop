/**
 * Ads reporting in D1 (migration 0089): connections, ad accounts, Meta's
 * objects and their daily numbers.
 *
 * Meta's numbers are written **only when they changed**: each upsert's
 * update runs only where a value differs, so reading the last 28 days again
 * every day (Meta keeps correcting them) costs a write only for the days
 * Meta really corrected. That keeps the sync within D1's write budget on the
 * Free plan. Rows are packed below D1's 100 bound parameters per statement.
 *
 * A token is written here and read back only by `connectionToken`; no other
 * read returns it.
 */

import { and, asc, desc, eq, getTableColumns, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { getTableConfig, type SQLiteColumn, type SQLiteTable } from "drizzle-orm/sqlite-core";
import type { AppDb } from "../db/client";
import { marketingAccountRates, marketingAccounts, marketingAssets, marketingConnections, marketingDaily, marketingDailyAssets, marketingDailyPlacements, marketingDailyRegions, marketingObjects, marketingSyncRuns } from "../db/schema";
import { MAX_BOUND_PARAMS } from "../queries/d1-limits";
import type { AdAccount, TokenCheck } from "./meta/connect";
import { carriesAdId } from "./meta/url-template";
import type { MarketingObject } from "./meta/entities";
import { META_RESULT_KEYS, type AdDay, type AssetDay, type PlacementDay, type RegionDay } from "./meta/insights";
import { wilayaOfRegion } from "./meta/regions";
import type { MarketingErrorKind, MarketingPlatform, SyncCause, SyncOutcome } from "./model";

type BatchStatement = Parameters<AppDb["batch"]>[0][number];
type ConnectionRow = typeof marketingConnections.$inferSelect;
type AccountRow = typeof marketingAccounts.$inferSelect;
type ObjectRow = typeof marketingObjects.$inferInsert;
type DailyRow = typeof marketingDaily.$inferInsert;
type RegionRow = typeof marketingDailyRegions.$inferInsert;

const PLATFORM: MarketingPlatform = "meta";

/**
 * The statements of an upsert that writes a row only when one of its values
 * changed (or when `alsoWhen` holds). `keys` identify the row; `keep` are
 * never rewritten (when it was first seen); `stamps` are rewritten with the
 * row but never compared (when it was last written).
 */
function changedOnlyUpserts<T extends SQLiteTable>(
  db: AppDb,
  table: T,
  rows: Record<string, unknown>[],
  options: { keys: string[]; keep?: string[]; stamps?: string[]; alsoWhen?: SQL },
): BatchStatement[] {
  if (rows.length === 0) return [];
  const columns = getTableColumns(table) as Record<string, SQLiteColumn>;
  const tableName = getTableConfig(table).name;
  const keys = new Set(options.keys);
  const keep = new Set(options.keep ?? []);
  const stamps = new Set(options.stamps ?? []);
  const updated = Object.entries(columns).filter(([key]) => !keys.has(key) && !keep.has(key));
  const compared = updated.filter(([key]) => !stamps.has(key));
  const differs = sql.join(
    compared.map(([, column]) => sql.raw(`"${tableName}"."${column.name}" IS NOT excluded."${column.name}"`)),
    sql.raw(" OR "),
  );
  const setWhere = options.alsoWhen ? sql`(${differs}) OR (${options.alsoWhen})` : differs;
  const set = Object.fromEntries(updated.map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]));
  const perStatement = Math.max(1, Math.floor(MAX_BOUND_PARAMS / Object.keys(columns).length));
  const statements: BatchStatement[] = [];
  for (let i = 0; i < rows.length; i += perStatement) {
    statements.push(
      (db.insert(table) as any)
        .values(rows.slice(i, i + perStatement))
        .onConflictDoUpdate({ target: options.keys.map((key) => columns[key]), set, setWhere }) as BatchStatement,
    );
  }
  return statements;
}

/** Runs statements in batches; returns how many rows they wrote. */
async function runAll(db: AppDb, statements: BatchStatement[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < statements.length; i += 50) {
    const chunk = statements.slice(i, i + 50);
    const results = (await db.batch(chunk as [BatchStatement, ...BatchStatement[]])) as unknown[];
    for (const result of results) written += Number((result as { meta?: { changes?: number } })?.meta?.changes ?? 0);
  }
  return written;
}

// ─── Connections ─────────────────────────────────────────────────────────────

/** A connection as the API shows it: never the token. */
export interface ConnectionView {
  id: string;
  platform: MarketingPlatform;
  label: string;
  subjectId: string | null;
  subjectName: string | null;
  tokenType: string | null;
  scopes: string[];
  expiresAt: string | null;
  dataAccessExpiresAt: string | null;
  status: ConnectionRow["status"];
  errorKind: string | null;
  errorMessage: string | null;
  checkedAt: string | null;
  createdAt: string;
}

function connectionView(row: ConnectionRow): ConnectionView {
  let scopes: string[] = [];
  try {
    const parsed = JSON.parse(row.scopes ?? "[]");
    if (Array.isArray(parsed)) scopes = parsed.filter((s): s is string => typeof s === "string");
  } catch {
    scopes = [];
  }
  return {
    id: row.id,
    platform: row.platform,
    label: row.label,
    subjectId: row.subjectId,
    subjectName: row.subjectName,
    tokenType: row.tokenType,
    scopes,
    expiresAt: row.expiresAt,
    dataAccessExpiresAt: row.dataAccessExpiresAt,
    status: row.status,
    errorKind: row.errorKind,
    errorMessage: row.errorMessage,
    checkedAt: row.checkedAt,
    createdAt: row.createdAt,
  };
}

export async function listConnections(db: AppDb): Promise<ConnectionView[]> {
  const rows = await db.select().from(marketingConnections).where(eq(marketingConnections.platform, PLATFORM)).orderBy(asc(marketingConnections.createdAt));
  return rows.map(connectionView);
}

export async function getConnection(db: AppDb, id: string): Promise<ConnectionView | null> {
  const [row] = await db.select().from(marketingConnections).where(and(eq(marketingConnections.id, id), eq(marketingConnections.platform, PLATFORM))).limit(1);
  return row ? connectionView(row) : null;
}

/** The token of a connection: for the sync and the check only. */
export async function connectionToken(db: AppDb, id: string): Promise<string | null> {
  const [row] = await db.select({ token: marketingConnections.accessToken }).from(marketingConnections).where(eq(marketingConnections.id, id)).limit(1);
  return row?.token ?? null;
}

function checkColumns(check: TokenCheck, now: string) {
  return {
    subjectId: check.subjectId,
    subjectName: check.subjectName,
    tokenType: check.tokenType,
    scopes: JSON.stringify(check.scopes),
    expiresAt: check.expiresAt,
    dataAccessExpiresAt: check.dataAccessExpiresAt,
    status: "ok" as const,
    errorKind: null,
    errorMessage: null,
    checkedAt: now,
    updatedAt: now,
  };
}

/** The statements that keep the accounts a check found: new ones are added unfollowed; known ones take Meta's current details. */
function accountStatements(db: AppDb, connectionId: string, accounts: AdAccount[], now: string): BatchStatement[] {
  return accounts.map((account) =>
    db
      .insert(marketingAccounts)
      .values({
        platform: PLATFORM,
        accountId: account.accountId,
        connectionId,
        name: account.name,
        currency: account.currency,
        timezoneName: account.timezoneName,
        timezoneOffsetHours: account.timezoneOffsetHours,
        accountStatus: account.status,
        followed: false,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [marketingAccounts.platform, marketingAccounts.accountId],
        set: {
          name: account.name,
          currency: account.currency,
          timezoneName: account.timezoneName,
          timezoneOffsetHours: account.timezoneOffsetHours,
          accountStatus: account.status,
          // An account read through a working connection stays with it; one left without (or with a broken one) moves to this one.
          connectionId: sql`CASE WHEN ${marketingAccounts.connectionId} IS NULL OR ${marketingAccounts.connectionId} = ${connectionId} OR ${marketingAccounts.connectionId} IN (SELECT id FROM marketing_connections WHERE status <> 'ok') THEN ${connectionId} ELSE ${marketingAccounts.connectionId} END`,
          updatedAt: now,
        },
      }),
  );
}

export async function createConnection(db: AppDb, input: { id: string; label: string; token: string; createdBy: string | null; check: TokenCheck; now: string }): Promise<void> {
  const { id, label, token, createdBy, check, now } = input;
  await db.batch([
    db.insert(marketingConnections).values({ id, platform: PLATFORM, label, accessToken: token, createdBy, createdAt: now, ...checkColumns(check, now) }),
    ...accountStatements(db, id, check.accounts, now),
  ] as [BatchStatement, ...BatchStatement[]]);
}

/** A check that answered: the connection is working again and its accounts are refreshed. */
export async function saveCheck(db: AppDb, id: string, check: TokenCheck, now: string): Promise<void> {
  await db.batch([db.update(marketingConnections).set(checkColumns(check, now)).where(eq(marketingConnections.id, id)), ...accountStatements(db, id, check.accounts, now)] as [BatchStatement, ...BatchStatement[]]);
}

/** Meta refused the token: the connection is broken until the merchant pastes a new one or a check answers. */
export async function markConnectionBroken(db: AppDb, id: string, error: { kind: MarketingErrorKind; message: string }, now: string): Promise<void> {
  await db.update(marketingConnections).set({ status: "broken", errorKind: error.kind, errorMessage: error.message.slice(0, 500), checkedAt: now, updatedAt: now }).where(eq(marketingConnections.id, id));
}

export async function renameConnection(db: AppDb, id: string, label: string, now: string): Promise<boolean> {
  const result = await db.update(marketingConnections).set({ label, updatedAt: now }).where(and(eq(marketingConnections.id, id), eq(marketingConnections.platform, PLATFORM))).returning({ id: marketingConnections.id });
  return result.length > 0;
}

/** Replaces a connection's token after a check of the new one answered. */
export async function replaceToken(db: AppDb, id: string, token: string, check: TokenCheck, now: string): Promise<void> {
  await db.batch([db.update(marketingConnections).set({ accessToken: token, ...checkColumns(check, now) }).where(eq(marketingConnections.id, id)), ...accountStatements(db, id, check.accounts, now)] as [BatchStatement, ...BatchStatement[]]);
}

/** Removes a connection; its accounts stop being followed and keep every day already read. */
export async function deleteConnection(db: AppDb, id: string, now: string): Promise<boolean> {
  const [, removed] = await db.batch([
    db.update(marketingAccounts).set({ followed: false, updatedAt: now }).where(eq(marketingAccounts.connectionId, id)),
    db.delete(marketingConnections).where(and(eq(marketingConnections.id, id), eq(marketingConnections.platform, PLATFORM))).returning({ id: marketingConnections.id }),
  ]);
  return (removed as unknown[]).length > 0;
}

// ─── Ad accounts ─────────────────────────────────────────────────────────────

export type AccountView = Omit<AccountRow, "platform">;

export async function listAccounts(db: AppDb): Promise<AccountView[]> {
  const rows = await db.select().from(marketingAccounts).where(eq(marketingAccounts.platform, PLATFORM)).orderBy(desc(marketingAccounts.followed), asc(marketingAccounts.name));
  return rows.map(({ platform: _platform, ...rest }) => rest);
}

export async function getAccount(db: AppDb, accountId: string): Promise<AccountRow | null> {
  const [row] = await db.select().from(marketingAccounts).where(and(eq(marketingAccounts.platform, PLATFORM), eq(marketingAccounts.accountId, accountId))).limit(1);
  return row ?? null;
}

/**
 * Follows an account from `backfillFrom` (an account day), or stops
 * following it. Following again keeps the days already read; a deeper
 * backfill only moves the start back.
 */
export async function setFollowed(db: AppDb, accountId: string, input: { followed: boolean; backfillFrom: string | null; now: string }): Promise<AccountRow | null> {
  const { followed, backfillFrom, now } = input;
  const [row] = await db
    .update(marketingAccounts)
    .set(
      followed
        ? {
            followed: true,
            followedAt: sql`COALESCE(${marketingAccounts.followedAt}, ${now})`,
            backfillFrom: backfillFrom ? sql`CASE WHEN ${marketingAccounts.backfillFrom} IS NULL OR ${marketingAccounts.backfillFrom} > ${backfillFrom} THEN ${backfillFrom} ELSE ${marketingAccounts.backfillFrom} END` : sql`${marketingAccounts.backfillFrom}`,
            retryAfter: null,
            updatedAt: now,
          }
        : { followed: false, updatedAt: now },
    )
    .where(and(eq(marketingAccounts.platform, PLATFORM), eq(marketingAccounts.accountId, accountId), followed ? sql`${marketingAccounts.connectionId} IS NOT NULL` : sql`1 = 1`))
    .returning();
  return row ?? null;
}

/** An account the sync may read now: followed, through a working connection, not asked to wait. */
export interface DueAccount {
  account: AccountRow;
  connectionId: string;
}

/** The followed accounts due a sync, the longest unsynced first. */
export async function accountsDue(db: AppDb, now: string, limit: number): Promise<DueAccount[]> {
  const rows = await db
    .select({ account: marketingAccounts })
    .from(marketingAccounts)
    .innerJoin(marketingConnections, eq(marketingConnections.id, marketingAccounts.connectionId))
    .where(
      and(
        eq(marketingAccounts.platform, PLATFORM),
        eq(marketingAccounts.followed, true),
        eq(marketingConnections.status, "ok"),
        or(isNull(marketingAccounts.retryAfter), lt(marketingAccounts.retryAfter, now)),
      ),
    )
    .orderBy(sql`${marketingAccounts.recentSyncedAt} IS NOT NULL`, asc(marketingAccounts.recentSyncedAt))
    .limit(limit);
  return rows.map(({ account }) => ({ account, connectionId: account.connectionId! }));
}

export type AccountProgress = Partial<Pick<AccountRow, "entitiesSyncedAt" | "recentSyncedAt" | "windowSyncedOn" | "regionsSyncedOn" | "backfilledFrom" | "retryAfter" | "errorKind" | "errorMessage" | "errorAt" | "resumeJson">>;

export async function saveAccountProgress(db: AppDb, accountId: string, progress: AccountProgress, now: string): Promise<void> {
  if (Object.keys(progress).length === 0) return;
  await db.update(marketingAccounts).set({ ...progress, updatedAt: now }).where(and(eq(marketingAccounts.platform, PLATFORM), eq(marketingAccounts.accountId, accountId)));
}

// ─── Meta's objects and numbers ──────────────────────────────────────────────

/** Keeps campaigns, ad sets and ads; returns the rows written (unchanged ones cost nothing, apart from a daily "still seen"). */
export async function upsertObjects(db: AppDb, objects: MarketingObject[], now: string): Promise<number> {
  const rows: ObjectRow[] = objects.map((o) => ({
    platform: PLATFORM,
    objectId: o.id,
    level: o.level,
    accountId: o.accountId,
    campaignId: o.campaignId,
    adsetId: o.adsetId,
    name: o.name,
    effectiveStatus: o.effectiveStatus,
    configuredStatus: o.configuredStatus,
    objective: o.objective,
    optimizationGoal: o.optimizationGoal,
    promotedPixelId: o.promotedPixelId,
    promotedEvent: o.promotedEvent,
    attributionSpec: o.attributionSpec,
    dailyBudgetMinor: o.dailyBudgetMinor,
    lifetimeBudgetMinor: o.lifetimeBudgetMinor,
    createdTime: o.createdTime,
    updatedTime: o.updatedTime,
    creativeId: o.creativeId,
    creativeType: o.creativeType,
    urlTags: o.urlTags,
    link: o.link,
    carriesAdId: o.level === "ad" ? carriesAdId(o.urlTags, o.link) : null,
    thumbnailUrl: o.thumbnailUrl,
    thumbnailExpiresAt: o.thumbnailExpiresAt,
    videoId: o.videoId,
    firstSeenAt: now,
    lastSeenAt: now,
  }));
  const dayAgo = new Date(Date.parse(now) - 86_400_000).toISOString();
  // "Still seen" moves at most once a day when nothing else changed.
  return runAll(db, changedOnlyUpserts(db, marketingObjects, rows, { keys: ["platform", "objectId"], keep: ["firstSeenAt"], stamps: ["lastSeenAt"], alsoWhen: sql`${marketingObjects.lastSeenAt} < ${dayAgo}` }));
}

/** The per-window detail of a day, or null when Meta gave none. */
function windowsJson(day: AdDay): string | null {
  const detail: Record<string, unknown> = {};
  for (const key of META_RESULT_KEYS) if (Object.keys(day.results[key].windows).length > 0) detail[key] = day.results[key].windows;
  if (Object.keys(day.purchaseValue.windowsMicros).length > 0) detail.purchaseValueMicros = day.purchaseValue.windowsMicros;
  return Object.keys(detail).length > 0 ? JSON.stringify(detail) : null;
}

export function dailyRow(day: AdDay, now: string): DailyRow {
  return {
    platform: PLATFORM,
    adId: day.adId,
    day: day.day,
    accountId: day.accountId,
    campaignId: day.campaignId,
    adsetId: day.adsetId,
    currency: day.currency,
    attributionSetting: day.attributionSetting,
    spendMicros: day.spendMicros,
    impressions: day.impressions,
    reach: day.reach,
    clicks: day.clicks,
    linkClicks: day.linkClicks,
    outboundClicks: day.outboundClicks,
    landingPageViews: day.landingPageViews,
    videoPlays: day.videoPlays,
    video3sViews: day.videoThreeSecondViews,
    videoThruplays: day.videoThruPlays,
    videoP25: day.videoP25,
    videoP50: day.videoP50,
    videoP75: day.videoP75,
    videoP95: day.videoP95,
    videoP100: day.videoP100,
    purchases: day.results.purchases.value,
    purchaseValueMicros: day.purchaseValue.valueMicros,
    leads: day.results.leads.value,
    checkouts: day.results.checkouts.value,
    addsToCart: day.results.addsToCart.value,
    contentViews: day.results.contentViews.value,
    messagingStarted: day.results.messagingStarted.value,
    windowsJson: windowsJson(day),
    fetchedAt: now,
  };
}

/** Keeps ad days; returns the rows written. `fetched_at` moves only when Meta's numbers did. */
export async function upsertDays(db: AppDb, days: AdDay[], now: string): Promise<number> {
  return runAll(db, changedOnlyUpserts(db, marketingDaily, days.map((day) => dailyRow(day, now)), { keys: ["platform", "adId", "day"], stamps: ["fetchedAt"] }));
}

/** Keeps region days, each with the wilaya Meta's region is; returns the rows written. */
export async function upsertRegions(db: AppDb, regions: RegionDay[], currency: string, now: string): Promise<number> {
  const rows: RegionRow[] = regions.map((r) => ({
    platform: PLATFORM,
    campaignId: r.campaignId,
    day: r.day,
    region: r.region,
    accountId: r.accountId,
    currency,
    wilayaId: wilayaOfRegion(r.region),
    spendMicros: r.spendMicros,
    impressions: r.impressions,
    linkClicks: r.linkClicks,
    fetchedAt: now,
  }));
  return runAll(db, changedOnlyUpserts(db, marketingDailyRegions, rows, { keys: ["platform", "campaignId", "day", "region"], stamps: ["fetchedAt"] }));
}

/** Keeps placement days of ad sets; returns the rows written. */
export async function upsertPlacements(db: AppDb, placements: PlacementDay[], currency: string, now: string): Promise<number> {
  const rows: (typeof marketingDailyPlacements.$inferInsert)[] = placements.map((p) => ({
    platform: PLATFORM,
    adsetId: p.adsetId,
    day: p.day,
    publisherPlatform: p.publisherPlatform,
    platformPosition: p.platformPosition,
    accountId: p.accountId,
    campaignId: p.campaignId,
    currency: p.currency || currency,
    spendMicros: p.spendMicros,
    impressions: p.impressions,
    linkClicks: p.linkClicks,
    purchases: p.purchases,
    fetchedAt: now,
  }));
  return runAll(db, changedOnlyUpserts(db, marketingDailyPlacements, rows, { keys: ["platform", "adsetId", "day", "publisherPlatform", "platformPosition"], stamps: ["fetchedAt"] }));
}

/** Keeps the assets an ad showed and its days split by them; returns the rows written. */
export async function upsertAssetDays(db: AppDb, days: AssetDay[], currency: string, now: string): Promise<number> {
  const assets = new Map<string, typeof marketingAssets.$inferInsert>();
  for (const d of days) {
    assets.set(`${d.accountId}|${d.asset.key}`, {
      platform: PLATFORM,
      accountId: d.accountId,
      assetKey: d.asset.key,
      kind: d.asset.kind,
      name: d.asset.name,
      text: d.asset.text,
      thumbnailUrl: d.asset.thumbnailUrl,
      firstSeenAt: now,
      lastSeenAt: now,
    });
  }
  // One video shown under two of Meta's asset ids in one ad is one asset: its rows are added, never written twice in one statement.
  const merged = new Map<string, AssetDay>();
  for (const d of days) {
    const key = `${d.adId}|${d.day}|${d.asset.key}`;
    const seen = merged.get(key);
    merged.set(key, seen ? { ...seen, spendMicros: seen.spendMicros + d.spendMicros, impressions: seen.impressions + d.impressions, linkClicks: seen.linkClicks + d.linkClicks, purchases: seen.purchases + d.purchases, video3sViews: seen.video3sViews + d.video3sViews } : d);
  }
  const rows: (typeof marketingDailyAssets.$inferInsert)[] = [...merged.values()].map((d) => ({
    platform: PLATFORM,
    adId: d.adId,
    day: d.day,
    assetKey: d.asset.key,
    kind: d.asset.kind,
    accountId: d.accountId,
    campaignId: d.campaignId,
    adsetId: d.adsetId,
    currency: d.currency || currency,
    spendMicros: d.spendMicros,
    impressions: d.impressions,
    linkClicks: d.linkClicks,
    purchases: d.purchases,
    video3sViews: d.video3sViews,
    fetchedAt: now,
  }));
  return runAll(db, [
    ...changedOnlyUpserts(db, marketingAssets, [...assets.values()], { keys: ["platform", "accountId", "assetKey"], keep: ["firstSeenAt"], stamps: ["lastSeenAt"] }),
    ...changedOnlyUpserts(db, marketingDailyAssets, rows, { keys: ["platform", "adId", "day", "assetKey"], stamps: ["fetchedAt"] }),
  ]);
}

/** Ads of an account that have days between two days but are not known as objects yet. */
export async function unknownAdIds(db: AppDb, accountId: string, from: string, to: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ adId: marketingDaily.adId })
    .from(marketingDaily)
    .leftJoin(marketingObjects, and(eq(marketingObjects.platform, marketingDaily.platform), eq(marketingObjects.objectId, marketingDaily.adId)))
    .where(and(eq(marketingDaily.platform, PLATFORM), eq(marketingDaily.accountId, accountId), sql`${marketingDaily.day} BETWEEN ${from} AND ${to}`, isNull(marketingObjects.objectId)));
  return rows.map((row) => row.adId);
}

// ─── Sync runs ───────────────────────────────────────────────────────────────

/** Runs are kept this long; the account row keeps the latest state. */
export const SYNC_RUN_KEEP_DAYS = 30;

export async function recordRun(
  db: AppDb,
  run: { id: string; accountId: string | null; connectionId: string | null; cause: SyncCause; startedAt: string; finishedAt: string; outcome: SyncOutcome; steps: string[]; calls: number; rowsWritten: number; maxUsagePct: number; errorKind: string | null; errorMessage: string | null },
): Promise<void> {
  const keepFrom = new Date(Date.parse(run.finishedAt) - SYNC_RUN_KEEP_DAYS * 86_400_000).toISOString();
  await db.batch([
    db.insert(marketingSyncRuns).values({
      id: run.id,
      platform: PLATFORM,
      accountId: run.accountId,
      connectionId: run.connectionId,
      cause: run.cause,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      outcome: run.outcome,
      steps: JSON.stringify(run.steps),
      calls: run.calls,
      rowsWritten: run.rowsWritten,
      maxUsagePct: run.maxUsagePct,
      errorKind: run.errorKind,
      errorMessage: run.errorMessage?.slice(0, 500) ?? null,
    }),
    db.delete(marketingSyncRuns).where(lt(marketingSyncRuns.startedAt, keepFrom)),
  ]);
}

export async function latestRuns(db: AppDb, accountIds: string[], perAccount = 5) {
  if (accountIds.length === 0) return [];
  const rows = await db
    .select()
    .from(marketingSyncRuns)
    .where(and(eq(marketingSyncRuns.platform, PLATFORM), inArray(marketingSyncRuns.accountId, accountIds.slice(0, 90))))
    .orderBy(desc(marketingSyncRuns.startedAt))
    .limit(perAccount * Math.min(accountIds.length, 90));
  return rows;
}

const ACCOUNT_RATE_FIELDS = {
  id: marketingAccountRates.id,
  accountId: marketingAccountRates.accountId,
  validFrom: marketingAccountRates.validFrom,
  chargedMicros: marketingAccountRates.chargedMicros,
  paidCentimes: marketingAccountRates.paidCentimes,
  createdAt: marketingAccountRates.createdAt,
};
export type AccountRateRow = { id: string; accountId: string; validFrom: string; chargedMicros: number; paidCentimes: number; createdAt: string };

/** Every ad account's Real Cost, each account's newest first. */
export async function listAccountRates(db: AppDb): Promise<AccountRateRow[]> {
  return db.select(ACCOUNT_RATE_FIELDS).from(marketingAccountRates).where(eq(marketingAccountRates.platform, PLATFORM)).orderBy(asc(marketingAccountRates.accountId), desc(marketingAccountRates.validFrom));
}

/** Sets an ad account's Real Cost from one of its days; the same account and day again replaces it. */
export async function setAccountRate(db: AppDb, input: { accountId: string; validFrom: string; chargedMicros: number; paidCentimes: number; createdBy: string | null; now: string }): Promise<AccountRateRow> {
  const { now, ...row } = input;
  return (await db
    .insert(marketingAccountRates)
    .values({ id: crypto.randomUUID(), platform: PLATFORM, ...row, createdAt: now })
    .onConflictDoUpdate({
      target: [marketingAccountRates.platform, marketingAccountRates.accountId, marketingAccountRates.validFrom],
      set: { chargedMicros: row.chargedMicros, paidCentimes: row.paidCentimes, createdBy: row.createdBy, createdAt: now },
    })
    .returning(ACCOUNT_RATE_FIELDS)
    .get())!;
}

/** Removes a Real Cost entered by mistake; the days it held take the one before, or the store's rate. */
export async function removeAccountRate(db: AppDb, accountId: string, id: string): Promise<AccountRateRow | null> {
  return (
    (await db
      .delete(marketingAccountRates)
      .where(and(eq(marketingAccountRates.platform, PLATFORM), eq(marketingAccountRates.accountId, accountId), eq(marketingAccountRates.id, id)))
      .returning(ACCOUNT_RATE_FIELDS)
      .get()) ?? null
  );
}
