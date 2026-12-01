import { inArray, lt } from "drizzle-orm";
import type { AppDb } from "../db/client";
import { rateLimits } from "../db/schema";

/** Longer than the longest sign-in window (password resets: one hour), so no live count is ever cut short. */
export const SIGN_IN_RATE_LIMIT_KEPT_MS = 2 * 60 * 60 * 1000;
const PRUNE_BATCH = 500;
const PRUNE_ROUNDS = 20;

/** Removes the rate-limit rows no window can still need, in bounded batches; returns how many went. */
export async function pruneSignInRateLimits(db: AppDb, now: Date): Promise<number> {
  const cutoff = now.getTime() - SIGN_IN_RATE_LIMIT_KEPT_MS;
  let removed = 0;
  for (let round = 0; round < PRUNE_ROUNDS; round++) {
    const stale = db.select({ id: rateLimits.id }).from(rateLimits).where(lt(rateLimits.lastRequest, cutoff)).limit(PRUNE_BATCH);
    const gone = await db.delete(rateLimits).where(inArray(rateLimits.id, stale)).returning({ id: rateLimits.id });
    removed += gone.length;
    if (gone.length < PRUNE_BATCH) break;
  }
  return removed;
}
