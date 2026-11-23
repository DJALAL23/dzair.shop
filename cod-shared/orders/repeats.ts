/**
 * Repeat Orders: one customer (one phone) ordering again within 24 hours of
 * another of their orders. A shopper who did not see the thank-you page, or
 * was not called back yet, orders again; so does one buying a second for a
 * relative. Only the confirmation call can tell the two apart, so the team
 * sees every order of that phone from the day around it.
 *
 * Meta is told one shop purchase per customer and product a day. A shopper's
 * order that repeats a shopper's order of the same customer placed in the 24
 * hours before it, with a product in common, and not cancelled, sends no
 * checkout conversion, from the server or from the browser: Meta merges a
 * browser copy with a server copy of one event, never two server events, so
 * not sending it is the only sure way. A confirmed or delivered conversion is
 * a person's decision and is always sent.
 */

import { and, asc, eq, ne, sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../db/client";
import { orders } from "../db/schema";

export const REPEAT_WINDOW_HOURS = 24;

const ISO = "%Y-%m-%dT%H:%M:%fZ";

/** `created_at` moved by `hours` (negative: earlier), in the stored ISO form so it compares as text. */
function shifted(createdAt: SQL, hours: number): SQL {
  return sql`strftime(${ISO}, ${createdAt}, ${`${hours >= 0 ? "+" : ""}${hours} hours`})`;
}

/** For an open order of the list, the customer's other open orders placed within 24 hours of it; 0 for a cancelled one. */
export function otherOrdersOfPhoneSql(): SQL<number> {
  return sql<number>`(CASE WHEN orders.status = 'cancelled' THEN 0 ELSE (SELECT count(*) FROM orders AS twin
    WHERE twin.customer_id = orders.customer_id AND twin.id <> orders.id AND twin.status <> 'cancelled'
      AND twin.created_at > ${shifted(sql`orders.created_at`, -REPEAT_WINDOW_HOURS)}
      AND twin.created_at < ${shifted(sql`orders.created_at`, REPEAT_WINDOW_HOURS)}) END)`;
}

/** Only orders, not cancelled, with another order of their phone, not cancelled, within 24 hours. */
export function hasOtherOrdersOfPhoneSql(): SQL {
  return sql`(orders.status <> 'cancelled' AND EXISTS (SELECT 1 FROM orders AS twin
    WHERE twin.customer_id = orders.customer_id AND twin.id <> orders.id AND twin.status <> 'cancelled'
      AND twin.created_at > ${shifted(sql`orders.created_at`, -REPEAT_WINDOW_HOURS)}
      AND twin.created_at < ${shifted(sql`orders.created_at`, REPEAT_WINDOW_HOURS)}))`;
}

export interface PhoneTwin {
  id: string;
  orderNumber: string;
  createdAt: string;
  status: (typeof orders.$inferSelect)["status"];
  total: number;
  products: string[];
  /** It has a product in common with the order: most likely the same order placed twice. */
  sharesProduct: boolean;
}

/** Every other order of the customer placed within 24 hours of this one, cancelled ones too, oldest first. */
export async function ordersOfPhoneAround(db: AppDb, order: { id: string; customerId: string; createdAt: string }): Promise<PhoneTwin[]> {
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      createdAt: orders.createdAt,
      status: orders.status,
      total: sql<number>`${orders.price} + ${orders.deliveryFee}`,
      products: sql<string | null>`(SELECT json_group_array(line.product_name) FROM order_products AS line WHERE line.order_id = orders.id)`,
      sharesProduct: sql<number>`EXISTS (SELECT 1 FROM order_products AS mine JOIN order_products AS theirs ON theirs.product_id = mine.product_id WHERE mine.order_id = ${order.id} AND theirs.order_id = orders.id)`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.customerId, order.customerId),
        ne(orders.id, order.id),
        sql`${orders.createdAt} > ${shifted(sql`${order.createdAt}`, -REPEAT_WINDOW_HOURS)}`,
        sql`${orders.createdAt} < ${shifted(sql`${order.createdAt}`, REPEAT_WINDOW_HOURS)}`,
      ),
    )
    .orderBy(asc(orders.createdAt), asc(orders.id))
    .limit(20)
    .all();
  return rows.map((row) => ({
    id: row.id,
    orderNumber: row.orderNumber,
    createdAt: row.createdAt,
    status: row.status,
    total: Number(row.total),
    products: parseNames(row.products),
    sharesProduct: Boolean(row.sharesProduct),
  }));
}

function parseNames(json: string | null): string[] {
  if (!json) return [];
  try {
    const names: unknown = JSON.parse(json);
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The earlier shopper's order this one repeats, for Meta: same customer, in
 * the 24 hours before, a product in common, not cancelled, placed at the
 * storefront. Null when this order is the customer's first such purchase.
 */
export function earlierPurchaseSql(orderId: SQL | string): SQL<string | null> {
  const id = typeof orderId === "string" ? sql`${orderId}` : orderId;
  return sql<string | null>`(SELECT earlier.order_number FROM orders AS this
    JOIN orders AS earlier ON earlier.customer_id = this.customer_id AND earlier.id <> this.id
    WHERE this.id = ${id}
      AND (earlier.created_at < this.created_at OR (earlier.created_at = this.created_at AND earlier.id < this.id))
      AND earlier.created_at >= ${shifted(sql`this.created_at`, -REPEAT_WINDOW_HOURS)}
      AND earlier.status <> 'cancelled'
      AND EXISTS (SELECT 1 FROM business_events AS placed WHERE placed.order_id = earlier.id AND placed.type = 'order.created' AND placed.origin = 'storefront')
      AND EXISTS (SELECT 1 FROM order_products AS theirs WHERE theirs.order_id = earlier.id AND theirs.product_id IN (SELECT mine.product_id FROM order_products AS mine WHERE mine.order_id = this.id))
    ORDER BY earlier.created_at, earlier.id LIMIT 1)`;
}

/** The order number of the earlier purchase this order repeats; null when Meta should count it. */
export async function repeatedPurchaseOf(db: AppDb, orderId: string): Promise<string | null> {
  const row = await db.select({ earlier: earlierPurchaseSql(sql`${orders.id}`) }).from(orders).where(eq(orders.id, orderId)).get();
  return row?.earlier ?? null;
}
