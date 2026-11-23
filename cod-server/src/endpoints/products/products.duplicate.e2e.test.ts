/**
 * Duplicating a product through the real route stack onto real D1, with its
 * files in the store's media.
 *
 * Proved: the copy is the product as it was — every column, variant, image,
 * collection and translation — but a draft, with no stock, its own handle and
 * SKUs and its own image rows; nothing of the original changes; what belongs
 * to the original (reviews, offers, stock history) is not copied; a second
 * copy takes the next suffix; and removing the copy keeps every file the
 * original still shows.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { signIn } from "@/test-utils/sign-in";
import { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import type { AppContext } from "@/types";
import { errorHandler } from "@/middleware/error";
import { openApiValidationHook } from "@/openapi/validation-hook";
import { createTestD1, type TestD1 } from "@/test-utils/d1";
import { TEST_MEDIA_VARS, testMedia } from "@/test-utils/media";
import { webp } from "../../../../cod-shared/media/hosts/testing/files";
import * as schema from "@/db/schema";
import productsRouter from "./routes";

const dbModule = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/db", () => dbModule);

const T = "2026-10-16T10:00:00.000Z";
const KEY = (n: string) => `products/${n.repeat(32)}.webp`;

let d1: TestD1;
let app: OpenAPIHono<AppContext>;
let scopes = ["products:read", "products:manage"];

beforeAll(async () => {
  d1 = await createTestD1();
  app = new OpenAPIHono<AppContext>({ defaultHook: openApiValidationHook });
  app.use("*", async (c, next) => {
    c.env = { DB: d1.raw, MEDIA_BUCKET: d1.bucket, ...TEST_MEDIA_VARS } as never;
    signIn(c, { id: "u1", email: "s@example.com", name: "Staff", role: "staff", status: "active", apiKey: "k", scopes } as never);
    await next();
  });
  app.onError(errorHandler);
  app.route("/api/products", productsRouter);
}, 120_000);

afterAll(async () => {
  await d1?.dispose();
});

beforeEach(async () => {
  dbModule.getDb.mockReturnValue(d1.db);
  scopes = ["products:read", "products:manage"];
  const db = d1.db;
  for (const table of [
    schema.activityLogs, schema.media, schema.reviews, schema.offers, schema.stockMovements, schema.translations, schema.collectionProducts, schema.collections,
    schema.productImages, schema.productVariants, schema.products, schema.productCategories, schema.shippingProfiles, schema.stores,
  ]) {
    await db.delete(table);
  }
  for (const key of [KEY("a"), KEY("b")]) {
    if (await d1.bucket.head(key)) await d1.bucket.delete(key);
    await testMedia(d1).store({ key, contentType: "image/webp", body: webp() });
  }
  await db.insert(schema.stores).values({ id: "s1", name: "Store", createdAt: T, updatedAt: T });
  await db.insert(schema.productCategories).values({ id: "cat", name: "Robes", slug: "robes", createdAt: T, updatedAt: T } as never);
  await db.insert(schema.shippingProfiles).values({ id: "heavy", name: "Heavy", isDefault: false, createdAt: T, updatedAt: T } as never);
  await db.insert(schema.products).values({
    id: "p1", name: "Robe", handle: "robe", sku: null, hasVariants: true, price: 3000, compareAtPrice: 3500, costPrice: 1200,
    description: "Coton léger", descriptionFormat: "text",
    variantOptions: JSON.stringify([{ name: "Taille", values: [{ value: "M" }, { value: "L" }] }]),
    inventory: 0, trackInventory: true, lowStockThreshold: 3, categoryId: "cat", tags: JSON.stringify(["été"]), visibility: true,
    status: "ACTIVE", showInStore: true, publishedAt: T, shippingProfileId: "heavy", metaTitle: "Robe d'été", metaDescription: "Légère",
    createdAt: T, updatedAt: T,
  });
  await db.insert(schema.productImages).values([
    { id: "i1", productId: "p1", mediaKey: KEY("a"), altText: "Face", width: 800, height: 1000, position: 1, createdAt: T, updatedAt: T },
    { id: "i2", productId: "p1", mediaKey: KEY("b"), altText: "Dos", position: 2, createdAt: T, updatedAt: T },
  ]);
  await db.insert(schema.productVariants).values([
    { id: "vM", productId: "p1", variations: JSON.stringify({ Taille: "M" }), price: 3000, sku: "ROBE-M", inventory: 4, imageId: "i2", costPrice: 1100, barcode: "123", weightKg: 0.4, position: 1, createdAt: T, updatedAt: T },
    { id: "vL", productId: "p1", variations: JSON.stringify({ Taille: "L" }), price: 3200, sku: "ROBE-L", inventory: 7, active: false, position: 2, createdAt: T, updatedAt: T },
  ]);
  await db.insert(schema.collections).values([
    { id: "col", storeId: "s1", handle: "nouveautes", title: "Nouveautés", createdAt: T, updatedAt: T },
  ]);
  await db.insert(schema.products).values({ id: "p0", name: "Sac", handle: "sac", sku: "SAC", price: 900, inventory: 2, createdAt: T, updatedAt: T });
  await db.insert(schema.collectionProducts).values([
    { collectionId: "col", productId: "p1", position: 0, addedAt: T },
    { collectionId: "col", productId: "p0", position: 1, addedAt: T },
  ]);
  await db.insert(schema.translations).values([
    { resourceType: "product", resourceId: "p1", locale: "ar", key: "name", value: "فستان", sourceDigest: "d1", updatedAt: T },
    { resourceType: "product", resourceId: "p1", locale: "ar", key: 'option:["Taille"]', value: "المقاس", sourceDigest: "d2", updatedAt: T },
    { resourceType: "product", resourceId: "p0", locale: "ar", key: "name", value: "حقيبة", sourceDigest: "d3", updatedAt: T },
  ]);
  await db.insert(schema.reviews).values({ id: "r1", storeId: "s1", productId: "p1", customerName: "Karim", rating: 5, body: "Top", createdAt: T, updatedAt: T } as never);
  await db.insert(schema.offers).values({ id: "of1", name: "Sac offert", triggerProductId: "p1", rewardProductId: "p0", createdAt: T, updatedAt: T });
});

async function duplicate(id: string, body?: unknown) {
  const res = await app.request(`/api/products/${id}/duplicate`, {
    method: "POST",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json()) as any };
}

const product = (id: string) => d1.db.select().from(schema.products).where(eq(schema.products.id, id)).get();
const variantsOf = (id: string) => d1.db.select().from(schema.productVariants).where(eq(schema.productVariants.productId, id)).orderBy(schema.productVariants.position).all();
const imagesOf = (id: string) => d1.db.select().from(schema.productImages).where(eq(schema.productImages.productId, id)).orderBy(schema.productImages.position).all();
const without = <R extends Record<string, unknown>>(row: R, ...keys: string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));

describe("duplicating a product", () => {
  it("copies it as a draft with no stock, its own handle and SKUs, and answers the copy", async () => {
    const before = await product("p1");
    const { status, json } = await duplicate("p1", {});
    expect(status).toBe(201);
    const copyId = json.data.id as string;
    expect(copyId).not.toBe("p1");
    expect(json.data).toMatchObject({ name: "Robe (copy)", handle: "robe-copy", status: "DRAFT", publishedAt: null });

    const copy = (await product(copyId))!;
    expect(copy).toMatchObject({ name: "Robe (copy)", handle: "robe-copy", sku: null, status: "DRAFT", publishedAt: null, inventory: 0 });
    expect(copy.createdAt).not.toBe(T);
    expect(without(copy, "id", "name", "handle", "status", "publishedAt", "createdAt", "updatedAt")).toEqual(without(before!, "id", "name", "handle", "status", "publishedAt", "createdAt", "updatedAt"));
    expect(await product("p1")).toEqual(before);
  });

  it("copies every variant with its own SKU and no stock, its image pointing at the copy's own image", async () => {
    const copyId = (await duplicate("p1", {})).json.data.id as string;
    const images = await imagesOf(copyId);
    expect(images.map((image) => [image.mediaKey, image.altText, image.width, image.position])).toEqual([
      [KEY("a"), "Face", 800, 1],
      [KEY("b"), "Dos", null, 2],
    ]);
    expect(images.map((image) => image.id)).not.toContain("i1");

    const variants = await variantsOf(copyId);
    expect(variants.map((v) => [v.sku, v.inventory, v.price, v.costPrice, v.barcode, v.weightKg, v.active, v.variations])).toEqual([
      ["ROBE-M-COPY", 0, 3000, 1100, "123", 0.4, true, JSON.stringify({ Taille: "M" })],
      ["ROBE-L-COPY", 0, 3200, null, null, null, false, JSON.stringify({ Taille: "L" })],
    ]);
    expect(variants[0]!.imageId).toBe(images[1]!.id);
    expect(variants[1]!.imageId).toBeNull();
    expect((await variantsOf("p1")).map((v) => [v.sku, v.inventory, v.imageId])).toEqual([
      ["ROBE-M", 4, "i2"],
      ["ROBE-L", 7, null],
    ]);
  });

  it("joins the original's collections at their end, and carries its translations", async () => {
    const copyId = (await duplicate("p1", {})).json.data.id as string;
    const members = await d1.db.select().from(schema.collectionProducts).where(eq(schema.collectionProducts.collectionId, "col")).orderBy(schema.collectionProducts.position).all();
    expect(members.map((m) => [m.productId, m.position])).toEqual([
      ["p1", 0],
      ["p0", 1],
      [copyId, 2],
    ]);
    const copied = await d1.db.select().from(schema.translations).where(eq(schema.translations.resourceId, copyId)).all();
    expect(copied.map((row) => [row.locale, row.key, row.value, row.sourceDigest]).sort()).toEqual([
      ["ar", "name", "فستان", "d1"],
      ["ar", 'option:["Taille"]', "المقاس", "d2"],
    ]);
  });

  it("copies nothing that belongs to the original: reviews, offers, stock history", async () => {
    const copyId = (await duplicate("p1", {})).json.data.id as string;
    expect(await d1.db.select().from(schema.reviews).where(eq(schema.reviews.productId, copyId)).all()).toEqual([]);
    expect(await d1.db.select().from(schema.offers).all()).toHaveLength(1);
    expect(await d1.db.select().from(schema.stockMovements).all()).toEqual([]);
  });

  it("takes the name it is given; a second copy takes the next suffix; a product without options keeps a SKU", async () => {
    expect((await duplicate("p1", { name: "  Robe longue  " })).json.data).toMatchObject({ name: "Robe longue", handle: "robe-copy" });
    const second = (await duplicate("p1")).json.data;
    expect(second).toMatchObject({ name: "Robe (copy)", handle: "robe-copy-2" });
    expect((await variantsOf(second.id)).map((v) => v.sku)).toEqual(["ROBE-M-COPY-2", "ROBE-L-COPY-2"]);

    const sac = (await duplicate("p0")).json.data;
    expect(await product(sac.id)).toMatchObject({ sku: "SAC-COPY", handle: "sac-copy", inventory: 0, status: "DRAFT" });
  });

  it("skips a suffix any SKU of the copy would collide on, in products or variants", async () => {
    await d1.db.insert(schema.products).values({ id: "px", name: "X", handle: "x", sku: "ROBE-L-COPY", price: 1, createdAt: T, updatedAt: T });
    const copyId = (await duplicate("p1")).json.data.id as string;
    expect((await variantsOf(copyId)).map((v) => v.sku)).toEqual(["ROBE-M-COPY-2", "ROBE-L-COPY-2"]);
  });

  it("logs the copy as created from the original", async () => {
    const copyId = (await duplicate("p1")).json.data.id as string;
    const logs = await d1.db.select().from(schema.activityLogs).all();
    expect(logs.map((log) => [log.action, log.entityId, JSON.parse(log.metadata ?? "{}").duplicatedFrom])).toEqual([["product.created", copyId, "p1"]]);
  });

  it("removing the copy keeps the files the original still shows", async () => {
    const copyId = (await duplicate("p1")).json.data.id as string;
    expect((await app.request(`/api/products/${copyId}`, { method: "DELETE" })).status).toBe(200);
    expect(await imagesOf("p1")).toHaveLength(2);
    for (const key of [KEY("a"), KEY("b")]) expect(await d1.bucket.head(key)).not.toBeNull();
  });

  it("is refused for a product that does not exist (404), for a bad name (400) and without products:manage (403), writing nothing", async () => {
    const count = async () => (await d1.db.select().from(schema.products).all()).length;
    const before = await count();
    expect((await duplicate("nope", {})).status).toBe(404);
    expect((await duplicate("p1", { name: "" })).status).toBe(400);
    expect((await duplicate("p1", { name: "x".repeat(256) })).status).toBe(400);
    expect((await duplicate("p1", { price: 1 })).status).toBe(400);
    scopes = ["products:read"];
    expect((await duplicate("p1", {})).status).toBe(403);
    expect(await count()).toBe(before);
  });
});
