/**
 * What Meta was told about an order, from Wocart's own ledger
 * (`capi_event_log`): one place, so the ads report, the orders list and the
 * order page never disagree.
 *
 * **Sent** is a Purchase Meta accepted, at whichever stage the store reports
 * purchases (checkout, confirmation or delivery). **Held back** is a repeat
 * order (orders/repeats.ts) Meta was never sent a Purchase for: the checkout
 * conversion is not sent for a repeat, so Meta is not trained on duplicates.
 */

import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../db/client";
import { capiEventLog, orders } from "../db/schema";
import { earlierPurchaseSql } from "../orders/repeats";

/** The order (by its id column or value) has a Purchase Meta accepted. */
export function metaPurchaseSentSql(orderId: SQL = sql`orders.id`): SQL<number> {
  return sql<number>`EXISTS (SELECT 1 FROM capi_event_log AS sent WHERE sent.order_id = ${orderId} AND sent.event_name = 'Purchase' AND sent.status = 'sent')`;
}

/** Of the `orders` rows, the repeats Meta was never sent a Purchase for. */
export function metaHeldBackSql(): SQL {
  return sql`(NOT ${metaPurchaseSentSql()} AND ${earlierPurchaseSql(sql`orders.id`)} IS NOT NULL)`;
}

export type MetaPurchaseState = "sent" | "failed" | "held_back";

export interface MetaPurchase {
  state: MetaPurchaseState;
  /** When Meta accepted it, or when sending last failed. */
  at: string | null;
  /** The stage it was sent at: checkout, confirmed or delivered. */
  stage: string | null;
  /** Meta's refusal, for a failed send. */
  error: string | null;
  /** The earlier order a held-back repeat repeats. */
  repeatOf: { id: string; orderNumber: string } | null;
}

/** What Meta was told about one order's purchase; null when nothing was sent, tried or held back. */
export async function metaPurchaseOf(db: AppDb, orderId: string): Promise<MetaPurchase | null> {
  const [logged, repeat] = await db.batch([
    db
      .select({ status: capiEventLog.status, stage: capiEventLog.stage, at: capiEventLog.sentAt, error: capiEventLog.error })
      .from(capiEventLog)
      .where(and(eq(capiEventLog.orderId, orderId), eq(capiEventLog.eventName, "Purchase")))
      .orderBy(asc(capiEventLog.sentAt)),
    db.select({ earlier: earlierPurchaseSql(sql`${orders.id}`) }).from(orders).where(eq(orders.id, orderId)),
  ]);
  const sent = logged.find((row) => row.status === "sent");
  if (sent) return { state: "sent", at: sent.at, stage: sent.stage, error: null, repeatOf: null };
  const earlier = repeat[0]?.earlier ?? null;
  if (earlier) {
    const first = await db.select({ id: orders.id }).from(orders).where(eq(orders.orderNumber, earlier)).get();
    return { state: "held_back", at: null, stage: null, error: null, repeatOf: { id: first?.id ?? "", orderNumber: earlier } };
  }
  const failed = [...logged].reverse().find((row) => row.status === "failed");
  if (failed) return { state: "failed", at: failed.at, stage: failed.stage, error: failed.error, repeatOf: null };
  return null;
}
