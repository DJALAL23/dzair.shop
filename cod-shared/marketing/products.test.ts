import { describe, expect, it } from "vitest";
import { breakEven, buildProductRows, productOfLink, spendByProduct, type LineFact } from "./products";
import { emptyMetrics } from "./report";

const order = (over: Partial<LineFact["order"]> = {}): LineFact["order"] => ({
  orderId: "o", adId: "a", status: "ready", confirmedAt: null, deliveryFee: 600, wilayaId: 16, shipmentKind: "carrier", handoffState: "accepted",
  deliveredAt: null, returnedAt: null, cancelledAt: null, codAmount: 5_500, shippingCost: 600, returnFee: 900, driverFee: null, goodsCost: 0, unknownCostUnits: 0, ...over,
});
const line = (orderId: string, over: Partial<LineFact> = {}, outcome: Partial<LineFact["order"]> = {}): LineFact => ({
  orderId, productId: "robe", productName: "Robe", quantity: 1, returnedQuantity: 0, pricePerUnit: 4_900, lineTotal: 4_900, unitCost: 1_800, fromAd: true, order: order({ orderId, ...outcome }), ...over,
});

describe("breakEven", () => {
  it("is report 02's worked example: 1,155 DA per order", () => {
    // c = 0.70, d = 0.75, M = 4,900 − 1,800 − 600 = 2,500, R = 900.
    expect(breakEven({ orders: 20, shipped: 14, delivered: 9, returned: 3, revenue: 9 * 4_900, goodsCost: 9 * 1_800, deliveryCost: 9 * 600, returnCost: 3 * 900 })).toBeCloseTo(1_155, 6);
  });

  it("waits for a parcel to end, and can be below zero", () => {
    expect(breakEven({ orders: 5, shipped: 2, delivered: 0, returned: 0, revenue: 0, goodsCost: 0, deliveryCost: 0, returnCost: 0 })).toBeNull();
    expect(breakEven({ orders: 0, shipped: 0, delivered: 0, returned: 0, revenue: 0, goodsCost: 0, deliveryCost: 0, returnCost: 0 })).toBeNull();
    // Every parcel came back: each order loses its return cost.
    expect(breakEven({ orders: 2, shipped: 2, delivered: 0, returned: 2, revenue: 0, goodsCost: 0, deliveryCost: 0, returnCost: 1_800 })).toBe(-900);
  });
});

describe("buildProductRows", () => {
  it("rebuilds the worked example from orders", () => {
    const lines = [
      ...Array.from({ length: 9 }, (_, i) => line(`d${i}`, {}, { deliveredAt: "2026-11-12T00:00:00Z", codAmount: 4_900 })),
      ...Array.from({ length: 3 }, (_, i) => line(`r${i}`, {}, { returnedAt: "2026-11-14T00:00:00Z" })),
      ...Array.from({ length: 2 }, (_, i) => line(`t${i}`)),
      ...Array.from({ length: 6 }, (_, i) => line(`c${i}`, {}, { status: "cancelled", shipmentKind: null, handoffState: null })),
    ];
    const [robe] = buildProductRows(lines, new Map([["robe", { dzd: 23_100, unrated: false }]]));
    expect(robe).toMatchObject({ productId: "robe", orders: 20, adOrders: 20, shipped: 14, delivered: 9, returned: 3, revenue: 44_100, goodsCost: 16_200, deliveryCost: 5_400, returnCost: 2_700, spend: 23_100, costPerAdOrder: 1_155, breakEven: 1_155, marginPerDelivered: 2_500, deliveryRate: 0.75 });
  });

  it("shares an order's cash by the value kept, and its delivery cost by line value", () => {
    const delivered = { deliveredAt: "2026-11-12T00:00:00Z", shippingCost: 600, codAmount: 6_600 };
    const rows = buildProductRows(
      [line("o1", { productId: "robe", lineTotal: 4_000, pricePerUnit: 4_000 }, delivered), line("o1", { productId: "sac", productName: "Sac", lineTotal: 2_000, pricePerUnit: 2_000, unitCost: null }, delivered)],
      new Map(),
    );
    const of = (id: string) => rows.find((r) => r.productId === id)!;
    expect(of("robe")).toMatchObject({ orders: 1, delivered: 1, deliveryCost: 400, revenue: 4_400, goodsCost: 1_800, spend: 0 });
    expect(of("sac")).toMatchObject({ orders: 1, delivered: 1, deliveryCost: 200, revenue: 2_200, unknownCostUnits: 1 });
  });

  it("gives a refused line none of the cash, and free lines an even share", () => {
    const delivered = { deliveredAt: "2026-11-12T00:00:00Z", codAmount: 5_000 };
    const refused = buildProductRows([line("o1", { productId: "robe" }, delivered), line("o1", { productId: "sac", returnedQuantity: 1 }, delivered)], new Map());
    expect(refused.find((r) => r.productId === "robe")).toMatchObject({ revenue: 5_000 });
    expect(refused.find((r) => r.productId === "sac")).toMatchObject({ revenue: 0, delivered: 1 });
    const free = buildProductRows([line("o2", { productId: "robe", pricePerUnit: 0, lineTotal: 0 }, delivered), line("o2", { productId: "sac", pricePerUnit: 0, lineTotal: 0 }, delivered)], new Map());
    expect(free.map((r) => r.revenue)).toEqual([2_500, 2_500]);
  });

  it("keeps a deleted product by its name, counts refused units out, and names unknown delivery costs", () => {
    const rows = buildProductRows(
      [
        line("o1", { productId: null, productName: "Ancienne robe", quantity: 2, returnedQuantity: 1, lineTotal: 9_800 }, { deliveredAt: "2026-11-12T00:00:00Z", shippingCost: null, deliveryFee: 0 }),
        line("o2", { productId: null, productName: "Ancienne robe", fromAd: false }, { returnedAt: "2026-11-12T00:00:00Z", returnFee: null }),
      ],
      new Map(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ productId: null, name: "Ancienne robe", orders: 2, adOrders: 1, revenue: 5_500, goodsCost: 1_800, deliveryCost: 0, returnCost: 0, unknownDeliveryCost: 2 });
  });

  it("shows a product its ads spent on without an order, by its name", () => {
    const rows = buildProductRows([line("o1")], new Map([["robe", { dzd: 500, unrated: false }], ["sac", { dzd: 2_000, unrated: false }]]), new Map([["sac", "Sac cuir"]]));
    expect(rows.map((r) => r.productId)).toEqual(["sac", "robe"]);
    expect(rows[0]).toMatchObject({ name: "Sac cuir", orders: 0, adOrders: 0, spend: 2_000, costPerAdOrder: null, breakEven: null, deliveryRate: null });
    expect(rows[1]).toMatchObject({ orders: 1, spend: 500, costPerAdOrder: 500 });
  });

  it("gives no spend per order when part of the spend has no rate", () => {
    const [robe] = buildProductRows([line("o1")], new Map([["robe", { dzd: 1_000, unrated: true }]]));
    expect(robe).toMatchObject({ spend: null, costPerAdOrder: null });
  });
});

describe("productOfLink", () => {
  const landing = new Map<string, string | null>([["robe-ete", "robe"], ["sans-produit", null]]);
  const handles = new Map([["sac-cuir", "sac"]]);
  it("finds the product of a landing page or a product page, in any language", () => {
    expect(productOfLink("https://shop.example/lp/robe-ete?utm_content=1", landing, handles)).toBe("robe");
    expect(productOfLink("https://shop.example/fr/lp/robe-ete", landing, handles)).toBe("robe");
    expect(productOfLink("https://shop.example/products/sac-cuir", landing, handles)).toBe("sac");
    expect(productOfLink("https://shop.example/ar/products/sac-cuir", landing, handles)).toBe("sac");
  });

  it("finds none for another page, an unknown one, a page without a product, or no link", () => {
    expect(productOfLink("https://shop.example/", landing, handles)).toBeNull();
    expect(productOfLink("https://shop.example/lp/inconnue", landing, handles)).toBeNull();
    expect(productOfLink("https://shop.example/lp/sans-produit", landing, handles)).toBeNull();
    expect(productOfLink("https://shop.example/products/autre", landing, handles)).toBeNull();
    expect(productOfLink("not a url", landing, handles)).toBeNull();
    expect(productOfLink(null, landing, handles)).toBeNull();
  });
});

describe("spendByProduct", () => {
  it("adds the spend of every ad whose link names the product", () => {
    const ad = (link: string | null, dzd: number, unrated = false) => ({ link, metrics: { ...emptyMetrics(), spendDzd: dzd, unratedSpend: unrated ? [{ currency: "USD", amount: 1 }] : [] } });
    const spend = spendByProduct({ ads: [ad("https://s.example/lp/robe-ete", 1_000), ad("https://s.example/products/sac-cuir", 300, true), ad("https://s.example/lp/robe-ete", 500), ad(null, 9_999)] as never }, new Map([["robe-ete", "robe"]]), new Map([["sac-cuir", "sac"]]));
    expect(Object.fromEntries(spend)).toEqual({ robe: { dzd: 1_500, unrated: false }, sac: { dzd: 300, unrated: true } });
  });
});
