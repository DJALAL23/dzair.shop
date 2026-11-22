import { describe, expect, it } from "vitest";
import { addToDraft, draftOf, linesEditError, linesRequest, removeFromDraft, setQuantity, swapVariant, type DraftLine } from "./line-draft";
import type { OrderProduct } from "./types";

const sold = (id: string, over: Partial<OrderProduct> = {}): OrderProduct => ({
  id,
  orderId: "o1",
  productId: "p",
  productName: "Robe",
  variantId: null,
  variantLabel: null,
  quantity: 1,
  pricePerUnit: 2000,
  lineTotal: 2000,
  status: "fulfilled",
  returnedQuantity: 0,
  createdAt: "2026-11-20T08:00:00.000Z",
  offerId: null,
  offerName: null,
  reward: false,
  discount: 0,
  ...over,
});

const t = (key: string) => key;

describe("the draft of an order's lines", () => {
  it("starts as the order is; a gift and a removed product's line are locked", () => {
    const draft = draftOf([sold("a"), sold("g", { reward: true, productId: "gift" }), sold("o", { productId: null })]);
    expect(draft.map((line) => [line.key, line.lineId, line.locked, line.reward])).toEqual([
      ["a", "a", false, false],
      ["g", "g", true, true],
      ["o", "o", true, false],
    ]);
  });

  it("asks for every line: its own with their variant, a locked one without, a new one by product", () => {
    let draft = draftOf([sold("a", { variantId: "red" }), sold("g", { reward: true, productId: "gift", variantId: "x" })]);
    draft = addToDraft(draft, { productId: "q", variantId: null, quantity: 2, productName: "Sac", variantLabel: null }, "new-0");
    expect(linesRequest(draft)).toEqual([
      { id: "a", variantId: "red", quantity: 1 },
      { id: "g", quantity: 1 },
      { productId: "q", variantId: null, quantity: 2 },
    ]);
  });
});

describe("adding a product", () => {
  const base = () => draftOf([sold("a", { variantId: "red" }), sold("g", { reward: true, variantId: "blue" })]);

  it("already on a paid line: that line takes the units", () => {
    const draft = addToDraft(base(), { productId: "p", variantId: "red", quantity: 2, productName: "Robe", variantLabel: "Red" }, "new-0");
    expect(draft).toHaveLength(2);
    expect(draft[0]).toMatchObject({ key: "a", quantity: 3 });
  });

  it("held only by a gift: a new paid line", () => {
    const draft = addToDraft(base(), { productId: "p", variantId: "blue", quantity: 1, productName: "Robe", variantLabel: "Blue" }, "new-0");
    expect(draft.map((line) => line.key)).toEqual(["a", "g", "new-0"]);
    expect(draft[2]).toMatchObject({ lineId: null, locked: false, reward: false, variantId: "blue" });
  });
});

describe("swapping a variant", () => {
  it("changes the line in place", () => {
    const draft = swapVariant(draftOf([sold("a", { variantId: "red", quantity: 2 })]), "a", "blue", "Blue");
    expect(draft).toEqual([expect.objectContaining({ key: "a", lineId: "a", variantId: "blue", variantLabel: "Blue", quantity: 2 })]);
  });

  it("onto a variant another line holds: the two become that line", () => {
    const draft = swapVariant(draftOf([sold("a", { variantId: "red", quantity: 2 }), sold("b", { variantId: "blue", quantity: 1 })]), "a", "blue", "Blue");
    expect(draft).toEqual([expect.objectContaining({ key: "b", variantId: "blue", quantity: 3 })]);
  });

  it("never on a locked line", () => {
    const start = draftOf([sold("g", { reward: true, variantId: "red" })]);
    expect(swapVariant(start, "g", "blue", "Blue")).toEqual(start);
  });
});

describe("a quantity", () => {
  const start = (): DraftLine[] => draftOf([sold("a"), sold("g", { reward: true, productId: "gift" })]);

  it("is a whole number of at least one", () => {
    expect(setQuantity(start(), "a", 4)[0]!.quantity).toBe(4);
    expect(setQuantity(start(), "a", 0)[0]!.quantity).toBe(1);
    expect(setQuantity(start(), "a", 1.5)[0]!.quantity).toBe(1);
    expect(setQuantity(start(), "a", Number.NaN)[0]!.quantity).toBe(1);
  });

  it("of a locked line never changes", () => {
    expect(setQuantity(start(), "g", 3)[1]!.quantity).toBe(1);
  });
});

describe("removing a line", () => {
  it("takes it out of the draft, whatever it is", () => {
    expect(removeFromDraft(draftOf([sold("a"), sold("g", { reward: true })]), "g").map((line) => line.key)).toEqual(["a"]);
  });
});

describe("why an edit was refused", () => {
  it.each([
    ["ORDER_CHANGED", "lines_edit.error_changed"],
    ["INSUFFICIENT_STOCK", "lines_edit.error_stock"],
    ["ORDER_HAS_SHIPMENT", "lines_edit.error_has_shipment"],
    ["INVALID_STATUS_TRANSITION", "lines_edit.error_cancelled"],
    ["VARIANT_REQUIRED", "lines_edit.error_variant_required"],
    ["VARIANT_NOT_FOUND", "lines_edit.error_unavailable"],
    ["PRODUCT_NOT_FOUND", "lines_edit.error_unavailable"],
    ["REQUIRED_FIELD_MISSING", "lines_edit.error_no_lines"],
  ])("%s, in the merchant's words", (code, key) => {
    expect(linesEditError(Object.assign(new Error("raw"), { code }), t)).toBe(key);
  });

  it("anything else, as the server said it", () => {
    expect(linesEditError(Object.assign(new Error("Server says no"), { code: "OTHER" }), t)).toBe("Server says no");
    expect(linesEditError("plain", t)).toBe("plain");
  });
});
