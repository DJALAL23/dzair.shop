/**
 * Editing an order's lines before it is handed off: the customer, on the
 * confirmation call, changes a size or colour, takes one more, drops a
 * product, or adds another — in the same order, with the same delivery.
 *
 * Pure: the order's lines, what the merchant asks for and the catalog in,
 * the lines the order will have out. The rules, and why each one is what it is:
 *
 *  1. A product none of whose lines changed keeps exactly what it was sold
 *     at: its price, its offer, its gift and its coupon share. Editing one
 *     product never reprices another.
 *  2. A product one of whose lines changed — a quantity, a variant, a line
 *     added or removed — is priced again as a whole, the way the store
 *     prices it today: its quantity-pricing offer counts every unit of it
 *     (`offers/engine.ts`, rule 1), so "2 for 3,500 DA" taken down to one
 *     costs one unit's price, and taken up to two costs 3,500 DA. A line
 *     that changed is priced from the catalog; a line of it that did not
 *     keeps the unit price it was sold at.
 *  3. A changed line keeps its coupon share for the units it still has,
 *     never more than it had: the coupon never gives more than it did. A line
 *     an offer prices takes no coupon (engine rule 6); an added line has none.
 *  4. A gift (a reward line) and a line whose product was removed can be
 *     kept or removed, never changed. Gifts are never added: the merchant
 *     decides, with the customer on the phone.
 *  5. A product and variant appear on one paid line at most: one more unit
 *     is the same line's quantity.
 *  6. An order keeps at least one paid line. A product added is an active
 *     one: a draft or archived product is not for sale.
 *  7. Stock moves by the difference only, per product and variant: what
 *     the order no longer takes goes back, what it takes more of comes out.
 */
import { applyOffers, type OfferLine } from "../offers/engine";
import { lineKey } from "../queries/cart";
import { variantSelection, type CatalogSnapshot } from "../queries/catalog-snapshot";
import { variantLabel } from "../i18n/translations";

/** At most this many lines on an order a merchant edits. */
export const MAX_ORDER_LINES = 50;
/** At most this many units on one line. */
export const MAX_LINE_UNITS = 1000;

/** An order line as the edit reads it. */
export interface OrderLineRow {
  id: string;
  /** Null once its product was removed from the catalog. */
  productId: string | null;
  variantId: string | null;
  productName: string;
  variantLabel: string | null;
  sku: string | null;
  quantity: number;
  returnedQuantity: number;
  pricePerUnit: number;
  lineTotal: number;
  discount: number;
  offerId: string | null;
  offerName: string | null;
  reward: boolean;
}

/**
 * A line the order is to have: one of its lines (`id`), with its variant
 * (left out: unchanged) and quantity, or a product to add.
 */
export type LineRequest =
  | { id: string; variantId?: string | null; quantity: number }
  | { id?: undefined; productId: string; variantId?: string | null; quantity: number };

/** The catalog an edit reads: the rows its lines touch, and the products that are sold by variant. */
export interface EditCatalog extends CatalogSnapshot {
  /** Products with at least one active variant: a line of one names its variant. */
  variantRequired: ReadonlySet<string>;
}

/** What the edit does to a line: nothing, changes it, or adds it. */
export type LineChange = "kept" | "changed" | "added";

export interface PlannedLine {
  /** The line's id; null for a line to add. */
  id: string | null;
  change: LineChange;
  /** The variant is another than the line had: its cost is the new variant's. */
  variantChanged: boolean;
  productId: string | null;
  variantId: string | null;
  productName: string;
  variantLabel: string | null;
  sku: string | null;
  quantity: number;
  /** What one unit costs the customer, offer and coupon applied: quantity × unit = total. */
  pricePerUnit: number;
  lineTotal: number;
  discount: number;
  offerId: string | null;
  offerName: string | null;
  reward: boolean;
}

/** How one product (and variant) the store counts stock of moves: + back in stock, − taken out. */
export interface StockChange {
  productId: string;
  variantId: string | null;
  delta: number;
  /** What the stock holds now. */
  available: number;
}

export interface LinesPlan {
  lines: PlannedLine[];
  removed: OrderLineRow[];
  /** What the lines cost together: the order's price. */
  price: number;
  /** What the coupon takes off them together. */
  couponDiscount: number;
  stock: StockChange[];
  /** Items whose stock cannot cover what the edit takes out. */
  shortfalls: StockChange[];
  /** False when the lines come out as they are. */
  changed: boolean;
}

export type LinesRefusal =
  | { reason: "no_lines" }
  | { reason: "too_many_lines"; max: number }
  | { reason: "line_not_found"; lineId: string }
  | { reason: "locked_line"; lineId: string }
  | { reason: "duplicate_line"; productId: string; variantId: string | null }
  | { reason: "product_not_found"; productId: string }
  | { reason: "variant_required"; productId: string }
  | { reason: "variant_not_found"; productId: string; variantId: string };

export type LinesPlanning = { ok: true; plan: LinesPlan } | { ok: false; refusal: LinesRefusal };

interface Draft {
  existing: OrderLineRow | null;
  productId: string | null;
  variantId: string | null;
  quantity: number;
  /** Its variant or quantity is not what the line has (always, for a line to add). */
  touched: boolean;
}

const refuse = (refusal: LinesRefusal): LinesPlanning => ({ ok: false, refusal });

function draftsOf(current: readonly OrderLineRow[], requested: readonly LineRequest[]): Draft[] | LinesRefusal {
  const byId = new Map(current.map((line) => [line.id, line]));
  const seen = new Set<string>();
  const drafts: Draft[] = [];
  for (const request of requested) {
    if (request.id === undefined) {
      drafts.push({ existing: null, productId: request.productId, variantId: request.variantId ?? null, quantity: request.quantity, touched: true });
      continue;
    }
    const existing = byId.get(request.id);
    if (!existing) return { reason: "line_not_found", lineId: request.id };
    if (seen.has(request.id)) return { reason: "duplicate_line", productId: existing.productId ?? "", variantId: existing.variantId };
    seen.add(request.id);
    const variantId = request.variantId === undefined ? existing.variantId : request.variantId;
    const touched = variantId !== existing.variantId || request.quantity !== existing.quantity;
    if (touched && (existing.reward || existing.productId === null)) return { reason: "locked_line", lineId: existing.id };
    drafts.push({ existing, productId: existing.productId, variantId, quantity: request.quantity, touched });
  }
  return drafts;
}

function checkDraft(draft: Draft, catalog: EditCatalog): LinesRefusal | null {
  const productId = draft.productId!;
  const product = catalog.products.get(productId);
  if (!product || (draft.existing === null && product.status !== "ACTIVE")) return { reason: "product_not_found", productId };
  if (draft.variantId === null) return catalog.variantRequired.has(productId) ? { reason: "variant_required", productId } : null;
  const variant = catalog.variants.get(draft.variantId);
  if (!variant || variant.productId !== productId || !variant.active) return { reason: "variant_not_found", productId, variantId: draft.variantId };
  return null;
}

/** What one unit of a product (or its variant) costs in the catalog today. */
function catalogUnit(catalog: EditCatalog, productId: string, variantId: string | null): number {
  const variant = variantId ? catalog.variants.get(variantId) : undefined;
  return variant ? variant.price : (catalog.products.get(productId)?.price ?? 0);
}

/** The unit price a line that did not change is priced from: what it was sold at, or the catalog's when an offer set its price. */
function keptUnit(catalog: EditCatalog, line: OrderLineRow): number {
  if (line.offerId !== null) return catalogUnit(catalog, line.productId!, line.variantId);
  return (line.lineTotal + line.discount) / line.quantity;
}

function asIs(line: OrderLineRow): PlannedLine {
  return {
    id: line.id,
    change: "kept",
    variantChanged: false,
    productId: line.productId,
    variantId: line.variantId,
    productName: line.productName,
    variantLabel: line.variantLabel,
    sku: line.sku,
    quantity: line.quantity,
    pricePerUnit: line.pricePerUnit,
    lineTotal: line.lineTotal,
    discount: line.discount,
    offerId: line.offerId,
    offerName: line.offerName,
    reward: line.reward,
  };
}

/** Every paid line of one product, priced again as a whole (rules 2 and 3). */
function repriced(catalog: EditCatalog, productId: string, drafts: readonly Draft[]): PlannedLine[] {
  const product = catalog.products.get(productId)!;
  const offerLines: OfferLine[] = drafts.map((draft) => ({
    productId,
    variantId: draft.variantId,
    quantity: draft.quantity,
    unitPrice: draft.touched ? catalogUnit(catalog, productId, draft.variantId) : keptUnit(catalog, draft.existing!),
    offerId: drafts.find((entry) => entry.existing?.offerId)?.existing?.offerId ?? undefined,
  }));
  const tiers = catalog.offers.filter((offer) => offer.discountType === "quantity_price");
  const applied = applyOffers(offerLines, tiers, () => null);

  return drafts.map((draft, index) => {
    const { lineTotal: beforeCoupon, offerId } = applied.lines[index]!;
    const existing = draft.existing;
    const discount =
      offerId !== null || !existing ? 0 : Math.min(existing.discount, Math.floor((existing.discount * draft.quantity) / existing.quantity), beforeCoupon);
    const lineTotal = beforeCoupon - discount;
    const variant = draft.variantId ? catalog.variants.get(draft.variantId) : undefined;
    const names = draft.touched
      ? { productName: product.name, variantLabel: variant ? variantLabel(variantSelection(variant)) : null, sku: variant ? variant.sku : product.sku }
      : { productName: existing!.productName, variantLabel: existing!.variantLabel, sku: existing!.sku };
    return {
      id: existing?.id ?? null,
      change: existing ? "changed" : "added",
      variantChanged: existing !== null && draft.variantId !== existing.variantId,
      productId,
      variantId: draft.variantId,
      ...names,
      quantity: draft.quantity,
      pricePerUnit: lineTotal / draft.quantity,
      lineTotal,
      discount,
      offerId,
      offerName: offerId === null ? null : (catalog.offers.find((offer) => offer.id === offerId)?.name ?? null),
      reward: false,
    } satisfies PlannedLine;
  });
}

/** A line that comes out as it was is kept, not changed. */
function settled(line: PlannedLine, existing: OrderLineRow | null): PlannedLine {
  if (!existing) return line;
  const same =
    line.variantId === existing.variantId &&
    line.quantity === existing.quantity &&
    line.lineTotal === existing.lineTotal &&
    line.discount === existing.discount &&
    line.offerId === existing.offerId;
  return same ? asIs(existing) : line;
}

function stockChanges(current: readonly OrderLineRow[], lines: readonly PlannedLine[], catalog: EditCatalog): StockChange[] {
  const changes = new Map<string, StockChange>();
  const move = (productId: string | null, variantId: string | null, units: number) => {
    if (productId === null || !catalog.products.get(productId)?.trackInventory) return;
    const key = lineKey(productId, variantId);
    const entry = changes.get(key) ?? {
      productId,
      variantId,
      delta: 0,
      available: variantId ? (catalog.variants.get(variantId)?.inventory ?? 0) : catalog.products.get(productId)!.inventory,
    };
    entry.delta += units;
    changes.set(key, entry);
  };
  for (const line of current) move(line.productId, line.variantId, line.quantity - line.returnedQuantity);
  const returnedOf = new Map(current.map((line) => [line.id, line.returnedQuantity]));
  for (const line of lines) move(line.productId, line.variantId, -(line.quantity - (line.id ? (returnedOf.get(line.id) ?? 0) : 0)));
  return [...changes.values()].filter((change) => change.delta !== 0);
}

/**
 * The lines the order will have, what they cost, and how stock moves — or
 * why the edit cannot be made. `requested` is every line the order is to
 * have, in the order to show them: a line of the order left out is removed.
 */
export function planOrderLines(current: readonly OrderLineRow[], requested: readonly LineRequest[], catalog: EditCatalog): LinesPlanning {
  if (requested.length > MAX_ORDER_LINES) return refuse({ reason: "too_many_lines", max: MAX_ORDER_LINES });

  const drafts = draftsOf(current, requested);
  if (!Array.isArray(drafts)) return refuse(drafts);

  for (const draft of drafts) {
    if (!draft.touched) continue;
    const refusal = checkDraft(draft, catalog);
    if (refusal) return refuse(refusal);
  }

  const paid = drafts.filter((draft) => !draft.existing?.reward);
  if (paid.length === 0) return refuse({ reason: "no_lines" });
  const keys = new Set<string>();
  for (const draft of paid) {
    if (draft.productId === null) continue;
    const key = lineKey(draft.productId, draft.variantId);
    if (keys.has(key)) return refuse({ reason: "duplicate_line", productId: draft.productId, variantId: draft.variantId });
    keys.add(key);
  }

  const kept = new Set(drafts.flatMap((draft) => (draft.existing ? [draft.existing.id] : [])));
  const removed = current.filter((line) => !kept.has(line.id));
  const touchedProducts = new Set<string>([
    ...paid.filter((draft) => draft.touched).map((draft) => draft.productId!),
    ...removed.filter((line) => !line.reward && line.productId !== null).map((line) => line.productId!),
  ]);

  const priced = new Map<Draft, PlannedLine>();
  for (const productId of touchedProducts) {
    const group = paid.filter((draft) => draft.productId === productId);
    if (group.length === 0) continue;
    const lines = repriced(catalog, productId, group);
    group.forEach((draft, index) => priced.set(draft, settled(lines[index]!, draft.existing)));
  }
  const lines = drafts.map((draft) => priced.get(draft) ?? asIs(draft.existing!));

  const stock = stockChanges(current, lines, catalog);
  return {
    ok: true,
    plan: {
      lines,
      removed,
      price: lines.reduce((sum, line) => sum + line.lineTotal, 0),
      couponDiscount: lines.reduce((sum, line) => sum + line.discount, 0),
      stock,
      shortfalls: stock.filter((change) => change.delta < 0 && change.available < -change.delta),
      changed: removed.length > 0 || lines.some((line) => line.change !== "kept"),
    },
  };
}
