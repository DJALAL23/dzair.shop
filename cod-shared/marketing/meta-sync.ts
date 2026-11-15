/**
 * Syncing one followed Meta ad account: what is due is read, in this order,
 * as far as the run's budget and Meta's limits allow, and the rest waits for
 * the next run.
 *
 * 1. **entities**: campaigns, ad sets and ads (every status), every six
 *    hours, or sooner when an ad that spent is not known yet;
 * 2. **recent**: yesterday and today, every run;
 * 3. **window**: the 28 days before, once a day (Meta keeps correcting them);
 * 4. **regions**: spend by region over the last 28 days, once a day;
 * 5. **backfill**: older days, 30 at a time, back to the day the merchant
 *    asked for, never beyond the 37 months Meta keeps.
 *
 * Before each call it asks the run's budget (`canCall`), and after each
 * answer it reads Meta's usage: above 75 % of any limit it stops. A refusal
 * is acted on: a refused token breaks the connection; a throttle waits what
 * Meta says (15 minutes at least); too much data splits the range; a range
 * too far back clamps the backfill to what Meta keeps.
 */

import type { AppDb } from "../db/client";
import { accountDayOf, addDays } from "./account-day";
import { ALL_STATUSES_FILTER, AD_FIELDS, ADSET_FIELDS, CAMPAIGN_FIELDS, objectOf, type MarketingObject } from "./meta/entities";
import { GraphError, USAGE_STOP_PCT, type GraphClient, type GraphParams, type GraphUsage } from "./meta/graph";
import { adDayOf, AD_DAY_FIELDS, ATTRIBUTION_WINDOWS, regionDayOf, REGION_DAY_FIELDS, type AdDay, type RegionDay } from "./meta/insights";
import { META_HISTORY_MONTHS, META_SETTLE_DAYS, type ObjectLevel, type SyncCause, type SyncOutcome } from "./model";
import { markConnectionBroken, saveAccountProgress, unknownAdIds, upsertDays, upsertObjects, upsertRegions, type AccountProgress } from "./queries";
import type { marketingAccounts } from "../db/schema";

type AccountRow = typeof marketingAccounts.$inferSelect;

export const SYNC_STEPS = ["entities", "recent", "window", "regions", "backfill"] as const;
export type SyncStep = (typeof SYNC_STEPS)[number];

export const ENTITIES_EVERY_MS = 6 * 3_600_000;
export const BACKFILL_SLICE_DAYS = 30;
const PAGE_LIMIT = 500;
const OBJECT_PAGE_LIMIT = 100;
const MAX_PAGES_PER_LIST = 40;
const MIN_WAIT_MS = 15 * 60_000;
const ERROR_WAIT_MS = 6 * 3_600_000;

export interface SyncResult {
  outcome: SyncOutcome;
  steps: SyncStep[];
  calls: number;
  rowsWritten: number;
  maxUsagePct: number;
  errorKind: string | null;
  errorMessage: string | null;
}

export interface SyncInput {
  db: AppDb;
  client: GraphClient;
  account: AccountRow;
  connectionId: string;
  cause: SyncCause;
  now: Date;
  /** Whether one more call to Meta fits this run. */
  canCall: () => boolean;
}

/** Where a run cut short stopped: the next run goes on from Meta's cursor instead of starting the list again. */
export type Resume =
  | { step: "entities"; level: ObjectLevel; after: string }
  | { step: "recent" | "window" | "regions" | "backfill"; kind: "days" | "regions"; since: string; until: string; after: string };

/** Stops the run early: the budget is spent or Meta is near its limit. Not an error. */
class Pause extends Error {
  constructor(readonly resume: Resume) {
    super("paused");
  }
}

export function parseResume(json: string | null): Resume | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Resume;
    return value && typeof value === "object" && typeof value.after === "string" && SYNC_STEPS.includes(value.step) ? value : null;
  } catch {
    return null;
  }
}

/** The first day Meta still answers for, with two days' margin. */
export function oldestReadableDay(now: Date, timezoneName: string, offsetHours: number | null): string {
  const back = new Date(now.getTime());
  back.setUTCMonth(back.getUTCMonth() - META_HISTORY_MONTHS);
  return addDays(accountDayOf(back, timezoneName, offsetHours), 2);
}

const later = (a: string, b: string) => (a > b ? a : b);

export async function syncAccount(input: SyncInput): Promise<SyncResult> {
  const { db, client, account, connectionId, cause, now, canCall } = input;
  const nowIso = now.toISOString();
  const today = accountDayOf(now, account.timezoneName, account.timezoneOffsetHours);
  const yesterday = addDays(today, -1);
  const oldest = oldestReadableDay(now, account.timezoneName, account.timezoneOffsetHours);
  const act = `act_${account.accountId}`;
  let resume = parseResume(account.resumeJson);

  const result: SyncResult = { outcome: "done", steps: [], calls: 0, rowsWritten: 0, maxUsagePct: 0, errorKind: null, errorMessage: null };
  const progress: AccountProgress = {};

  /** Meta said a limit is near: no further call this run. */
  let nearLimit = false;
  const watch = (usage: GraphUsage) => {
    result.maxUsagePct = Math.max(result.maxUsagePct, usage.maxPct);
    if (usage.waitSeconds > 0) progress.retryAfter = new Date(now.getTime() + Math.max(usage.waitSeconds * 1000, MIN_WAIT_MS)).toISOString();
    if (usage.maxPct >= USAGE_STOP_PCT) nearLimit = true;
  };

  /**
   * Every page of a list, each page a call, each page kept as it comes. Cut
   * short (budget spent, Meta near its limit), it pauses with where it
   * stopped; `from` is the cursor to go on from.
   */
  async function list(path: string, params: GraphParams, keep: (rows: Record<string, unknown>[]) => Promise<number>, from: string | null, pauseAt: (after: string) => Resume): Promise<void> {
    let after: string | null = from;
    for (let page = 0; page < MAX_PAGES_PER_LIST; page++) {
      // Paused before a list's first page, the resume point is that list's start (an empty cursor).
      if (nearLimit || !canCall()) throw new Pause(pauseAt(after ?? ""));
      result.calls += 1;
      const answer: { data: Record<string, unknown>[]; usage: GraphUsage; after: string | null } = await client.page<Record<string, unknown>>(path, params, after);
      result.rowsWritten += await keep(answer.data);
      after = answer.after;
      watch(answer.usage);
      if (!after) return;
    }
    throw new GraphError("too_much_data", `More than ${MAX_PAGES_PER_LIST} pages`, { status: 200, code: null, subcode: null, traceId: null });
  }

  /** A range of days, whole; split in two when Meta says it is too much at once. */
  async function insightsRange(step: Exclude<SyncStep, "entities">, kind: "days" | "regions", since: string, until: string): Promise<void> {
    const params: GraphParams =
      kind === "days"
        ? { level: "ad", fields: AD_DAY_FIELDS.join(","), action_attribution_windows: ATTRIBUTION_WINDOWS }
        : { level: "campaign", breakdowns: "region", fields: REGION_DAY_FIELDS.join(",") };
    const keep = (rows: Record<string, unknown>[]) => {
      if (kind === "days") {
        const days = rows.map(adDayOf).filter((d): d is AdDay => d !== null && d.accountId === account.accountId);
        return upsertDays(db, days, nowIso);
      }
      const regions = rows.map(regionDayOf).filter((r): r is RegionDay => r !== null && r.accountId === account.accountId);
      return upsertRegions(db, regions, account.currency, nowIso);
    };
    const resumed = resume && resume.step === step && "kind" in resume && resume.kind === kind && resume.since === since && resume.until === until ? resume.after : null;
    try {
      await list(`${act}/insights`, { ...params, time_increment: 1, time_range: { since, until }, limit: PAGE_LIMIT }, keep, resumed || null, (after) => ({ step, kind, since, until, after }));
    } catch (error) {
      if (error instanceof GraphError && error.kind === "too_much_data" && since < until) {
        const middle = addDays(since, Math.floor((Date.parse(until) - Date.parse(since)) / 172_800_000));
        await insightsRange(step, kind, since, middle);
        await insightsRange(step, kind, addDays(middle, 1), until);
        return;
      }
      throw error;
    }
    if (resumed !== null) resume = null;
  }

  const LEVELS: { level: ObjectLevel; edge: string; fields: readonly string[] }[] = [
    { level: "campaign", edge: "campaigns", fields: CAMPAIGN_FIELDS },
    { level: "adset", edge: "adsets", fields: ADSET_FIELDS },
    { level: "ad", edge: "ads", fields: AD_FIELDS },
  ];

  async function entities(): Promise<void> {
    const resumedLevel = resume?.step === "entities" ? resume.level : null;
    let reached = resumedLevel === null;
    for (const { level, edge, fields } of LEVELS) {
      if (!reached && level !== resumedLevel) continue;
      const from = !reached && resume?.step === "entities" ? resume.after || null : null;
      reached = true;
      const keep = (rows: Record<string, unknown>[]) =>
        upsertObjects(db, rows.map((row) => objectOf(level, row)).filter((o): o is MarketingObject => o !== null && o.accountId === account.accountId), nowIso);
      await list(`${act}/${edge}`, { fields: fields.join(","), filtering: ALL_STATUSES_FILTER, limit: OBJECT_PAGE_LIMIT }, keep, from, (after) => ({ step: "entities", level, after }));
    }
    if (resume?.step === "entities") resume = null;
  }

  const entitiesDue = resume?.step === "entities" || cause !== "schedule" || !account.entitiesSyncedAt || now.getTime() - Date.parse(account.entitiesSyncedAt) >= ENTITIES_EVERY_MS;

  try {
    if (entitiesDue) {
      await entities();
      progress.entitiesSyncedAt = nowIso;
      result.steps.push("entities");
    }

    await insightsRange("recent", "days", yesterday, today);
    progress.recentSyncedAt = nowIso;
    result.steps.push("recent");
    // An ad that spent and is not known yet: read the ads again on the next run.
    if (!entitiesDue && (await unknownAdIds(db, account.accountId, yesterday, today)).length > 0) progress.entitiesSyncedAt = null;

    if (account.windowSyncedOn !== today) {
      const from = later(addDays(today, -META_SETTLE_DAYS), oldest);
      if (from <= addDays(today, -2)) await insightsRange("window", "days", from, addDays(today, -2));
      progress.windowSyncedOn = today;
      result.steps.push("window");
    }

    if (account.regionsSyncedOn !== today) {
      await insightsRange("regions", "regions", later(addDays(today, -META_SETTLE_DAYS), oldest), today);
      progress.regionsSyncedOn = today;
      result.steps.push("regions");
    }

    if (account.backfillFrom) {
      const target = later(account.backfillFrom, oldest);
      const start = account.backfilledFrom ?? addDays(today, -META_SETTLE_DAYS);
      let reached = start;
      while (reached > target) {
        const until = addDays(reached, -1);
        const since = later(addDays(until, -(BACKFILL_SLICE_DAYS - 1)), target);
        // A slice whose days were read before the last run stopped goes on with its regions.
        const daysDone = resume?.step === "backfill" && resume.kind === "regions" && resume.since === since && resume.until === until;
        if (!daysDone) await insightsRange("backfill", "days", since, until);
        await insightsRange("backfill", "regions", since, until);
        reached = since;
        progress.backfilledFrom = since;
      }
      // Done: the start is recorded even when the window already covered every day asked.
      if (account.backfilledFrom !== reached) progress.backfilledFrom = reached;
      if (start > target) result.steps.push("backfill");
    }

    progress.resumeJson = null;
    progress.errorKind = null;
    progress.errorMessage = null;
    progress.errorAt = null;
  } catch (error) {
    if (error instanceof Pause) {
      result.outcome = "partial";
      progress.resumeJson = error.resume ? JSON.stringify(error.resume) : null;
    } else if (error instanceof GraphError) {
      result.outcome = "failed";
      result.errorKind = error.kind;
      result.errorMessage = error.message;
      progress.errorKind = error.kind;
      progress.errorMessage = error.message.slice(0, 500);
      progress.errorAt = nowIso;
      if (error.kind === "token") {
        await markConnectionBroken(db, connectionId, { kind: error.kind, message: error.message }, nowIso);
      } else if (error.kind === "throttled" || error.kind === "transient") {
        const wait = progress.retryAfter ? Date.parse(progress.retryAfter) - now.getTime() : 0;
        progress.retryAfter = new Date(now.getTime() + Math.max(wait, MIN_WAIT_MS)).toISOString();
      } else if (error.kind === "too_old") {
        // Meta keeps less than asked: the backfill ends where Meta's history does.
        progress.backfilledFrom = oldest;
      } else {
        progress.retryAfter = new Date(now.getTime() + ERROR_WAIT_MS).toISOString();
      }
    } else {
      throw error;
    }
  }

  await saveAccountProgress(db, account.accountId, progress, nowIso);
  return result;
}
