/**
 * Runs the Meta ads sync (cod-shared/marketing/meta-sync.ts) inside one
 * invocation's budget (ADR 0017): the hourly schedule takes the followed
 * accounts longest unsynced first; following an account, or the merchant's
 * "sync now", syncs that one account in the request's own time. Each run is
 * counted by its own meter, so the sync never eats the calls the other
 * scheduled work needs, and what it cannot finish resumes on the next run.
 */

import { createMeter, type Cost } from "@/events/meter";
import type { Env } from "@/types/env";
import { graphClient, META_GRAPH_ORIGIN } from "../../../cod-shared/marketing/meta/graph";
import { syncAccount, type SyncResult } from "../../../cod-shared/marketing/meta-sync";
import type { SyncCause } from "../../../cod-shared/marketing/model";
import { accountsDue, connectionToken, getAccount, recordRun } from "../../../cod-shared/marketing/queries";

/** The hourly schedule's share: Meta calls and D1 trips, within the Free plan's 50 and 1,000 per invocation. */
export const META_SCHEDULE_BUDGET: Cost = { external: 20, services: 300 };
/** A sync a merchant started: small enough to end within the time a request may keep working after its answer. */
export const META_REQUEST_BUDGET: Cost = { external: 15, services: 200 };
/** Accounts one scheduled run looks at, at most. */
export const META_ACCOUNTS_PER_RUN = 10;

/** One call, with the D1 trips a page of rows may take. */
const ONE_CALL: Cost = { external: 1, services: 12 };

/** Meta's origin, or a local fake when `META_GRAPH_URL` is a loopback address (development only). */
export function graphOrigin(env: Pick<Env, "META_GRAPH_URL">): string {
  const configured = env.META_GRAPH_URL?.trim();
  if (!configured) return META_GRAPH_ORIGIN;
  try {
    const url = new URL(configured);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    return loopback && (url.protocol === "http:" || url.protocol === "https:") ? url.origin : META_GRAPH_ORIGIN;
  } catch {
    return META_GRAPH_ORIGIN;
  }
}

export interface RunOutcome {
  accountId: string;
  result: SyncResult;
}

export async function runMetaSync(
  env: Pick<Env, "DB" | "META_GRAPH_URL">,
  options: { cause: SyncCause; now?: Date; accountId?: string; budget?: Cost; fetch?: typeof fetch; newId?: () => string } = { cause: "schedule" },
): Promise<RunOutcome[]> {
  const now = options.now ?? new Date();
  const budget = options.budget ?? (options.cause === "schedule" ? META_SCHEDULE_BUDGET : META_REQUEST_BUDGET);
  const meter = createMeter(env.DB, budget, options.fetch ?? fetch);
  const db = meter.db;
  const origin = graphOrigin(env);
  const newId = options.newId ?? (() => crypto.randomUUID());

  let due;
  if (options.accountId) {
    const account = await getAccount(db, options.accountId);
    due = account?.followed && account.connectionId ? [{ account, connectionId: account.connectionId }] : [];
  } else {
    due = await accountsDue(db, now.toISOString(), META_ACCOUNTS_PER_RUN);
  }

  const outcomes: RunOutcome[] = [];
  for (const { account, connectionId } of due) {
    if (!meter.fits({ external: 2, services: 30 })) break;
    const token = await connectionToken(db, connectionId);
    if (!token) continue;
    const startedAt = new Date();
    const client = graphClient({ token, fetch: meter.fetch, origin });
    let result: SyncResult;
    try {
      result = await syncAccount({ db, client, account, connectionId, cause: options.cause, now, canCall: () => meter.fits(ONE_CALL) });
    } catch (error) {
      // A fault of ours (D1, a bug), not Meta's: recorded, and the other accounts still sync.
      result = { outcome: "failed", steps: [], calls: 0, rowsWritten: 0, maxUsagePct: 0, errorKind: "unknown", errorMessage: (error as Error)?.message ?? "sync failed" };
      console.error("[ads] sync failed for an account:", result.errorMessage);
    }
    outcomes.push({ accountId: account.accountId, result });
    await recordRun(db, {
      id: newId(),
      accountId: account.accountId,
      connectionId,
      cause: options.cause,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      outcome: result.outcome,
      steps: result.steps,
      calls: result.calls,
      rowsWritten: result.rowsWritten,
      maxUsagePct: result.maxUsagePct,
      errorKind: result.errorKind,
      errorMessage: result.errorMessage,
    }).catch((error: unknown) => console.error("[ads] could not record a sync run:", (error as Error)?.message));
  }
  return outcomes;
}
