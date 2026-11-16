/**
 * Ads reporting's connections and ad accounts (cod-shared/marketing): the
 * merchant pastes a Meta token, Wocart checks it and lists the ad accounts
 * it opens, and the merchant follows the ones to report on. Following one
 * starts its first sync at once; the hourly schedule keeps it current.
 */
import type { Context } from "hono";
import type { z } from "@hono/zod-openapi";
import type { AppContext } from "@/types";
import { getDb } from "@/db";
import { logActivity, ACTIONS } from "@/lib/activity";
import { AppError, BusinessLogicError, NotFoundError } from "@/lib/errors/classes";
import { runMetaSync, graphOrigin } from "@/marketing/meta-runner";
import { ERROR_CATEGORIES, ERROR_CODES } from "../../../../cod-shared/errors/codes";
import { accountDayOf, addDays } from "../../../../cod-shared/marketing/account-day";
import { checkToken, type TokenCheck } from "../../../../cod-shared/marketing/meta/connect";
import { GraphError, graphClient } from "../../../../cod-shared/marketing/meta/graph";
import { DEFAULT_BACKFILL_DAYS } from "../../../../cod-shared/marketing/model";
import * as ads from "../../../../cod-shared/marketing/queries";
import { adsReportWithProducts } from "../../../../cod-shared/marketing/products";
import type * as v from "./validation";

const valid = <T>(c: Context<AppContext>, target: "json" | "param" | "query") => (c.req as unknown as { valid: (t: string) => T }).valid(target);

/** A sync asked again this soon after the last one is refused. */
export const SYNC_AGAIN_AFTER_MS = 2 * 60_000;

/** Work that may go on after the answer, or awaited where there is no execution context (tests). */
async function afterAnswer(c: Context<AppContext>, work: Promise<unknown>): Promise<void> {
  const guarded = work.catch((error: unknown) => console.error("[ads] background sync failed:", (error as Error)?.message));
  try {
    c.executionCtx.waitUntil(guarded);
  } catch {
    await guarded;
  }
}

/** What Meta's refusal means for the merchant. */
function refused(error: unknown): never {
  if (error instanceof GraphError) {
    if (error.kind === "token") throw new BusinessLogicError(`Meta refused this token: ${error.message}`, ERROR_CODES.ADS_TOKEN_REFUSED);
    if (error.kind === "permission") throw new BusinessLogicError(`Meta refused: ${error.message}`, ERROR_CODES.ADS_TOKEN_CANNOT_READ);
    throw new AppError(`Meta could not answer now (${error.kind}). Try again in a few minutes`, ERROR_CODES.ADS_PLATFORM_UNAVAILABLE, ERROR_CATEGORIES.SYSTEM, 503, { kind: error.kind });
  }
  throw error;
}

async function check(c: Context<AppContext>, token: string): Promise<TokenCheck> {
  let result: TokenCheck;
  try {
    result = await checkToken(graphClient({ token, fetch, origin: graphOrigin(c.env) }), token);
  } catch (error) {
    refused(error);
  }
  if (!result.canReadAds) throw new BusinessLogicError("This token cannot read ads: give it the ads_read permission", ERROR_CODES.ADS_TOKEN_CANNOT_READ, { scopes: result.scopes });
  return result;
}

async function connectionOrThrow(c: Context<AppContext>, id: string) {
  const connection = await ads.getConnection(getDb(c.env.DB), id);
  if (!connection) throw new NotFoundError("Ads connection", id);
  return connection;
}

const runView = (run: Awaited<ReturnType<typeof ads.latestRuns>>[number] | undefined) =>
  run
    ? {
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        cause: run.cause,
        outcome: run.outcome,
        steps: (() => {
          try {
            const steps = JSON.parse(run.steps ?? "[]");
            return Array.isArray(steps) ? steps.filter((s): s is string => typeof s === "string") : [];
          } catch {
            return [];
          }
        })(),
        calls: run.calls,
        rowsWritten: run.rowsWritten,
        errorKind: run.errorKind,
        errorMessage: run.errorMessage,
      }
    : null;

async function accountsView(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const accounts = await ads.listAccounts(db);
  const runs = await ads.latestRuns(db, accounts.filter((a) => a.followed).map((a) => a.accountId), 1);
  return accounts.map(({ resumeJson: _resume, windowSyncedOn: _w, regionsSyncedOn: _r, createdAt: _c, updatedAt: _u, ...account }) => ({
    ...account,
    lastRun: runView(runs.find((run) => run.accountId === account.accountId)),
  }));
}

/** GET /marketing/meta/connections */
export async function listConnections(c: Context<AppContext>) {
  return c.json({ success: true, data: await ads.listConnections(getDb(c.env.DB)) }, 200);
}

/** POST /marketing/meta/connections */
export async function createConnection(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { label, token } = valid<z.infer<typeof v.connectionCreateSchema>>(c, "json");
  const result = await check(c, token);
  const id = crypto.randomUUID();
  await ads.createConnection(db, { id, label, token, createdBy: c.get("user").id, check: result, now: new Date().toISOString() });
  await logActivity(db, c.get("user"), ACTIONS.ADS_CONNECTED, { type: "ads_connection", id, label }, { accounts: result.accounts.length, tokenType: result.tokenType });
  return c.json({ success: true, data: { connection: (await ads.getConnection(db, id))!, accounts: await accountsView(c) } }, 201);
}

/** PATCH /marketing/meta/connections/{id}: rename it, or give it a new token (checked first). */
export async function updateConnection(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { id } = valid<z.infer<typeof v.connectionParams>>(c, "param");
  const body = valid<z.infer<typeof v.connectionUpdateSchema>>(c, "json");
  const connection = await connectionOrThrow(c, id);
  const now = new Date().toISOString();
  if (body.token) {
    const result = await check(c, body.token);
    await ads.replaceToken(db, id, body.token, result, now);
    await logActivity(db, c.get("user"), ACTIONS.ADS_TOKEN_REPLACED, { type: "ads_connection", id, label: body.label ?? connection.label }, { tokenType: result.tokenType });
  }
  if (body.label) await ads.renameConnection(db, id, body.label, now);
  return c.json({ success: true, data: (await ads.getConnection(db, id))! }, 200);
}

/** POST /marketing/meta/connections/{id}/check: ask Meta again what the stored token is and opens. */
export async function checkConnection(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { id } = valid<z.infer<typeof v.connectionParams>>(c, "param");
  await connectionOrThrow(c, id);
  const token = (await ads.connectionToken(db, id))!;
  const now = new Date().toISOString();
  try {
    const result = await checkToken(graphClient({ token, fetch, origin: graphOrigin(c.env) }), token);
    await ads.saveCheck(db, id, result, now);
  } catch (error) {
    if (error instanceof GraphError && (error.kind === "token" || error.kind === "permission")) {
      await ads.markConnectionBroken(db, id, { kind: error.kind, message: error.message }, now);
    } else {
      refused(error);
    }
  }
  return c.json({ success: true, data: { connection: (await ads.getConnection(db, id))!, accounts: await accountsView(c) } }, 200);
}

/** DELETE /marketing/meta/connections/{id}: its accounts stop being followed; every day already read stays. */
export async function deleteConnection(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { id } = valid<z.infer<typeof v.connectionParams>>(c, "param");
  const connection = await connectionOrThrow(c, id);
  await ads.deleteConnection(db, id, new Date().toISOString());
  await logActivity(db, c.get("user"), ACTIONS.ADS_DISCONNECTED, { type: "ads_connection", id, label: connection.label });
  return c.json({ success: true, message: "Connection removed; the history of its ad accounts is kept" }, 200);
}

/** GET /marketing/meta/accounts */
export async function listAccounts(c: Context<AppContext>) {
  return c.json({ success: true, data: await accountsView(c) }, 200);
}

/** PATCH /marketing/meta/accounts/{accountId}: follow (and read back `backfillDays`) or stop following. */
export async function updateAccount(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { accountId } = valid<z.infer<typeof v.accountParams>>(c, "param");
  const { followed, backfillDays } = valid<z.infer<typeof v.accountUpdateSchema>>(c, "json");
  const account = await ads.getAccount(db, accountId);
  if (!account) throw new NotFoundError("Ad account", accountId);
  if (followed && !account.connectionId) throw new BusinessLogicError("This ad account's token was removed: connect a token that sees it first", ERROR_CODES.ADS_ACCOUNT_NOT_CONNECTED, { accountId });
  const now = new Date();
  const today = accountDayOf(now, account.timezoneName, account.timezoneOffsetHours);
  const backfillFrom = followed ? addDays(today, -(backfillDays ?? DEFAULT_BACKFILL_DAYS)) : null;
  await ads.setFollowed(db, accountId, { followed, backfillFrom, now: now.toISOString() });
  await logActivity(db, c.get("user"), followed ? ACTIONS.ADS_ACCOUNT_FOLLOWED : ACTIONS.ADS_ACCOUNT_UNFOLLOWED, { type: "ad_account", id: accountId, label: account.name }, followed ? { backfillFrom } : undefined);
  if (followed && !account.followed) await afterAnswer(c, runMetaSync(c.env, { cause: "follow", accountId, now }));
  return c.json({ success: true, data: (await accountsView(c)).find((a) => a.accountId === accountId)! }, 200);
}

const accountRateView = (row: ads.AccountRateRow) => ({
  id: row.id,
  accountId: row.accountId,
  validFrom: row.validFrom,
  charged: row.chargedMicros / 1_000_000,
  paidDzd: row.paidCentimes / 100,
  dinarsPerUnit: row.paidCentimes / 100 / (row.chargedMicros / 1_000_000),
  createdAt: row.createdAt,
});

/** GET /marketing/meta/real-costs: every ad account's Real Cost, each account's newest first. */
export async function listAccountRates(c: Context<AppContext>) {
  return c.json({ success: true, data: (await ads.listAccountRates(getDb(c.env.DB))).map(accountRateView) }, 200);
}

/** POST /marketing/meta/accounts/{accountId}/real-costs: what the account's spend really costs, from one of its days. */
export async function setAccountRate(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { accountId } = valid<z.infer<typeof v.accountParams>>(c, "param");
  const { validFrom, charged, paidDzd } = valid<z.infer<typeof v.accountRateSchema>>(c, "json");
  const account = await ads.getAccount(db, accountId);
  if (!account) throw new NotFoundError("Ad account", accountId);
  const chargedMicros = Math.round(charged * 1_000_000);
  const paidCentimes = Math.round(paidDzd * 100);
  if (chargedMicros < 1 || paidCentimes < 1) throw new BusinessLogicError("Both amounts must be above zero", ERROR_CODES.VALIDATION_FAILED, { charged, paidDzd });
  const user = c.get("user");
  const row = await ads.setAccountRate(db, { accountId, validFrom, chargedMicros, paidCentimes, createdBy: user?.id ?? null, now: new Date().toISOString() });
  await logActivity(db, user, ACTIONS.ADS_REAL_COST_SET, { type: "ad_account", id: accountId, label: account.name }, { validFrom, charged, currency: account.currency, paidDzd });
  return c.json({ success: true, data: accountRateView(row) }, 200);
}

/** DELETE /marketing/meta/accounts/{accountId}/real-costs/{id}: a Real Cost entered by mistake. */
export async function removeAccountRate(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { accountId, id } = valid<z.infer<typeof v.accountRateParams>>(c, "param");
  const removed = await ads.removeAccountRate(db, accountId, id);
  if (!removed) throw new NotFoundError("Real cost", id);
  const account = await ads.getAccount(db, accountId);
  await logActivity(db, c.get("user"), ACTIONS.ADS_REAL_COST_REMOVED, { type: "ad_account", id: accountId, label: account?.name ?? accountId }, { validFrom: removed.validFrom });
  return c.json({ success: true, message: "Removed" }, 200);
}

/** POST /marketing/meta/accounts/{accountId}/sync: read it now, within one request's budget; the schedule finishes the rest. */
export async function syncAccountNow(c: Context<AppContext>) {
  const db = getDb(c.env.DB);
  const { accountId } = valid<z.infer<typeof v.accountParams>>(c, "param");
  const account = await ads.getAccount(db, accountId);
  if (!account) throw new NotFoundError("Ad account", accountId);
  if (!account.followed || !account.connectionId) throw new BusinessLogicError("Follow this ad account first", ERROR_CODES.ADS_ACCOUNT_NOT_CONNECTED, { accountId });
  const now = new Date();
  const runs = await ads.latestRuns(db, [accountId], 1);
  const last = runs[0]?.startedAt;
  if (last && now.getTime() - Date.parse(last) < SYNC_AGAIN_AFTER_MS) {
    throw new AppError("This ad account was synced moments ago", ERROR_CODES.ADS_SYNC_TOO_SOON, ERROR_CATEGORIES.BUSINESS_LOGIC, 429, { retryAfterSeconds: Math.ceil((SYNC_AGAIN_AFTER_MS - (now.getTime() - Date.parse(last))) / 1000) });
  }
  await afterAnswer(c, runMetaSync(c.env, { cause: "manual", accountId, now }));
  return c.json({ success: true, message: "Sync started" }, 202);
}

/** GET /marketing/report: each ad's spend beside the orders it brought, for the orders placed in the period. */
export async function getReport(c: Context<AppContext>) {
  const period = valid<z.infer<typeof v.reportQuerySchema>>(c, "query");
  const report = await adsReportWithProducts(getDb(c.env.DB), period);
  return c.json({ success: true, data: report }, 200);
}
