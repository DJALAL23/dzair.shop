/**
 * The lines a merchant is shaping while the customer is on the phone. Only
 * the intent lives here — which line, which variant, how many, what to add;
 * every price comes from the server's quote (`quoteOrderLines`), so the
 * dashboard never prices an order itself.
 */
import type { Translate } from "@/i18n/core";
import type { LineEditRequest } from "./api";
import type { OrderProduct } from "./types";

export interface DraftLine {
  /** Stable across edits: the line's id, or a key for a line to add. */
  key: string;
  /** The order's line; null for a line to add. */
  lineId: string | null;
  productId: string | null;
  variantId: string | null;
  quantity: number;
  productName: string;
  variantLabel: string | null;
  /** A gift, or a line whose product was removed: kept or removed, never changed. */
  locked: boolean;
  reward: boolean;
}

/** The order's lines as they are. */
export function draftOf(products: readonly OrderProduct[]): DraftLine[] {
  return products.map((line) => ({
    key: line.id,
    lineId: line.id,
    productId: line.productId,
    variantId: line.variantId,
    quantity: line.quantity,
    productName: line.productName,
    variantLabel: line.variantLabel,
    locked: line.reward || line.productId === null,
    reward: line.reward,
  }));
}

/** The request for the server: every line the order is to have. */
export function linesRequest(draft: readonly DraftLine[]): LineEditRequest[] {
  return draft.map((line) =>
    line.lineId
      ? line.locked
        ? { id: line.lineId, quantity: line.quantity }
        : { id: line.lineId, variantId: line.variantId, quantity: line.quantity }
      : { productId: line.productId!, variantId: line.variantId, quantity: line.quantity },
  );
}

/** The paid line already holding this product and variant, other than `except`. */
function sameItem(draft: readonly DraftLine[], productId: string, variantId: string | null, except?: string): DraftLine | undefined {
  return draft.find((line) => !line.reward && line.key !== except && line.productId === productId && line.variantId === variantId);
}

/** A product added: one more of a line that already holds it, else a new line at the end. */
export function addToDraft(
  draft: readonly DraftLine[],
  item: { productId: string; variantId: string | null; quantity: number; productName: string; variantLabel: string | null },
  key: string,
): DraftLine[] {
  const existing = sameItem(draft, item.productId, item.variantId);
  if (existing) return draft.map((line) => (line === existing ? { ...line, quantity: line.quantity + item.quantity } : line));
  return [...draft, { key, lineId: null, ...item, locked: false, reward: false }];
}

/** A line's variant swapped; onto a variant another line already holds, the two become that one line. */
export function swapVariant(draft: readonly DraftLine[], key: string, variantId: string, variantLabel: string): DraftLine[] {
  const line = draft.find((entry) => entry.key === key);
  if (!line || line.locked || line.productId === null) return [...draft];
  const other = sameItem(draft, line.productId, variantId, key);
  if (other) return draft.filter((entry) => entry !== line).map((entry) => (entry === other ? { ...entry, quantity: entry.quantity + line.quantity } : entry));
  return draft.map((entry) => (entry === line ? { ...entry, variantId, variantLabel } : entry));
}

/** A line's quantity set: a whole number of at least one. */
export function setQuantity(draft: readonly DraftLine[], key: string, quantity: number): DraftLine[] {
  if (!Number.isInteger(quantity) || quantity < 1) return [...draft];
  return draft.map((line) => (line.key === key && !line.locked ? { ...line, quantity } : line));
}

export function removeFromDraft(draft: readonly DraftLine[], key: string): DraftLine[] {
  return draft.filter((line) => line.key !== key);
}

/** Why the lines could not be quoted or saved, in the merchant's words. */
export function linesEditError(cause: unknown, t: Translate): string {
  const code = typeof cause === "object" && cause !== null ? (cause as { code?: unknown }).code : undefined;
  switch (code) {
    case "ORDER_CHANGED":
      return t("lines_edit.error_changed");
    case "INSUFFICIENT_STOCK":
      return t("lines_edit.error_stock");
    case "ORDER_HAS_SHIPMENT":
      return t("lines_edit.error_has_shipment");
    case "INVALID_STATUS_TRANSITION":
      return t("lines_edit.error_cancelled");
    case "VARIANT_REQUIRED":
      return t("lines_edit.error_variant_required");
    case "VARIANT_NOT_FOUND":
    case "PRODUCT_NOT_FOUND":
      return t("lines_edit.error_unavailable");
    case "REQUIRED_FIELD_MISSING":
      return t("lines_edit.error_no_lines");
  }
  return cause instanceof Error ? cause.message : String(cause);
}
