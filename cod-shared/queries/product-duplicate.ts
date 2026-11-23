/**
 * Duplicating a product as a draft: a merchant who sells a new colour, size
 * or bundle of a product starts from the one they have instead of typing it
 * again.
 *
 * The copy is the product as it is — description, prices and costs, options
 * and variants, images, category, tags, shipping profile, SEO, collections
 * and translations — with what must not be shared made its own:
 *
 *  - It is a draft, never published: nobody can buy it and the store does
 *    not show it until the merchant makes it active.
 *  - Its stock is 0, on the product and every variant. Stock is what is on
 *    the shelf; a copy that inherited it would count the same units twice.
 *  - Its handle and SKUs are new: the original's with `-copy` / `-COPY`
 *    (then `-copy-2`, `-COPY-2`, …), the first suffix no product or variant
 *    holds. A product without options needs its SKU to be ordered, so it
 *    keeps one.
 *  - Its images are new rows showing the same files: removing either product
 *    releases only the files nothing else shows (`media/references.ts`).
 *
 * Reviews, offers, coupons, landing pages, orders and stock history belong
 * to the original and are not copied.
 *
 * Every column is copied from the original unless named here, so a column
 * added later is carried by a copy without this file changing. The copy is
 * written in one batch: all of it, or nothing.
 */
import { eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { AppDb } from "../db/client";
import { insertSelectRow } from "../db/insert-select";
import { collectionProducts, productImages, productVariants, products, translations } from "../db/schema";

type BatchStatement = Parameters<AppDb["batch"]>[0][number];

/** The longest product name. */
const NAME_MAX = 255;
/** Suffixes tried before falling back to a random one. */
const SUFFIX_TRIES = 20;
const WRITE_ATTEMPTS = 3;

export interface DuplicateProductInput {
  /** The copy's name; left out, the original's with " (copy)". */
  name?: string;
}

/** A row of `table` copied from the row the statement selects, with `overrides` in place of the original's values. */
function copiedRow<T extends SQLiteTable>(table: T, overrides: Partial<Record<keyof T["_"]["columns"], SQL>>) {
  const columns = getTableColumns(table) as Record<string, SQLiteColumn>;
  return insertSelectRow(table, { ...columns, ...overrides } as Partial<Record<keyof T["_"]["columns"], SQL | SQLiteColumn>>);
}

const suffixed = (value: string, suffix: string, n: number) => (n === 1 ? `${value}${suffix}` : `${value}${suffix}-${n}`);

/** The first suffix number (1, 2, …) none of whose values is taken, by `taken`, one query for every candidate. */
async function firstFree(candidatesOf: (n: number) => string[], taken: (values: string[]) => Promise<Set<string>>): Promise<number | null> {
  const tries = Array.from({ length: SUFFIX_TRIES }, (_, index) => index + 1);
  const held = await taken(tries.flatMap(candidatesOf));
  return tries.find((n) => candidatesOf(n).every((value) => !held.has(value))) ?? null;
}

async function takenHandles(db: AppDb, values: string[]): Promise<Set<string>> {
  const rows = await db.values<[string]>(sql`select j.value from json_each(${JSON.stringify(values)}) j where exists (select 1 from ${products} where ${products.handle} = j.value)`);
  return new Set(rows.map(([value]) => value));
}

async function takenSkus(db: AppDb, values: string[]): Promise<Set<string>> {
  const rows = await db.values<[string]>(sql`select j.value from json_each(${JSON.stringify(values)}) j
    where exists (select 1 from ${products} where ${products.sku} = j.value) or exists (select 1 from ${productVariants} where ${productVariants.sku} = j.value)`);
  return new Set(rows.map(([value]) => value));
}

const randomTag = () => crypto.randomUUID().slice(0, 6);

const isUniqueViolation = (error: unknown) =>
  /UNIQUE constraint failed: (products\.(handle|sku)|product_variants\.sku)/i.test(`${(error as Error)?.message ?? ""} ${String((error as { cause?: unknown })?.cause ?? "")}`);

/**
 * Copy the product as a draft with no stock. Returns the copy's id, or null
 * when there is no such product.
 */
export async function duplicateProduct(db: AppDb, sourceId: string, input: DuplicateProductInput = {}): Promise<{ id: string } | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await attemptDuplicate(db, sourceId, input);
    } catch (error) {
      if (!isUniqueViolation(error) || attempt >= WRITE_ATTEMPTS) throw error;
    }
  }
}

async function attemptDuplicate(db: AppDb, sourceId: string, input: DuplicateProductInput): Promise<{ id: string } | null> {
  const [sources, images, variants] = await db.batch([
    db.select({ name: products.name, handle: products.handle, sku: products.sku }).from(products).where(eq(products.id, sourceId)),
    db.select({ id: productImages.id }).from(productImages).where(eq(productImages.productId, sourceId)),
    db.select({ id: productVariants.id, sku: productVariants.sku }).from(productVariants).where(eq(productVariants.productId, sourceId)),
  ]);
  const source = sources[0];
  if (!source) return null;

  const skus = [...(source.sku ? [source.sku] : []), ...variants.map((variant) => variant.sku)];
  const handleN = await firstFree((n) => [suffixed(source.handle, "-copy", n)], (values) => takenHandles(db, values));
  const skuN = skus.length === 0 ? 1 : await firstFree((n) => skus.map((sku) => suffixed(sku, "-COPY", n)), (values) => takenSkus(db, values));
  const handleSuffix = handleN === null ? `-copy-${randomTag()}` : null;
  const skuSuffix = skuN === null ? `-COPY-${randomTag().toUpperCase()}` : null;
  const handleOf = (handle: string) => (handleSuffix ? `${handle}${handleSuffix}` : suffixed(handle, "-copy", handleN!));
  const skuOf = (sku: string) => (skuSuffix ? `${sku}${skuSuffix}` : suffixed(sku, "-COPY", skuN!));

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const name = (input.name?.trim() || `${source.name} (copy)`).slice(0, NAME_MAX);
  const imageIds = new Map(images.map((image) => [image.id, crypto.randomUUID()]));

  const statements: BatchStatement[] = [
    db.insert(products).select(
      db
        .select(
          copiedRow(products, {
            id: sql`${id}`,
            name: sql`${name}`,
            handle: sql`${handleOf(source.handle)}`,
            sku: sql`${source.sku === null ? null : skuOf(source.sku)}`,
            inventory: sql`0`,
            status: sql`'DRAFT'`,
            publishedAt: sql`null`,
            createdAt: sql`${now}`,
            updatedAt: sql`${now}`,
          }) as never,
        )
        .from(products)
        .where(eq(products.id, sourceId)),
    ),
  ];

  for (const [from, to] of imageIds) {
    statements.push(
      db.insert(productImages).select(
        db
          .select(copiedRow(productImages, { id: sql`${to}`, productId: sql`${id}`, createdAt: sql`${now}`, updatedAt: sql`${now}` }) as never)
          .from(productImages)
          .where(eq(productImages.id, from)),
      ),
    );
  }

  for (const variant of variants) {
    statements.push(
      db.insert(productVariants).select(
        db
          .select(
            copiedRow(productVariants, {
              id: sql`${crypto.randomUUID()}`,
              productId: sql`${id}`,
              sku: sql`${skuOf(variant.sku)}`,
              inventory: sql`0`,
              imageId: imageIds.size === 0 ? sql`null` : sql`(select json_extract(j.value, '$[1]') from json_each(${JSON.stringify([...imageIds])}) j where json_extract(j.value, '$[0]') = ${productVariants.imageId})`,
              createdAt: sql`${now}`,
              updatedAt: sql`${now}`,
            }) as never,
          )
          .from(productVariants)
          .where(eq(productVariants.id, variant.id)),
      ),
    );
  }

  statements.push(
    db.insert(collectionProducts).select(
      db
        .select(
          copiedRow(collectionProducts, {
            productId: sql`${id}`,
            position: sql`(select coalesce(max(last.position), -1) + 1 from ${collectionProducts} last where last.collection_id = ${collectionProducts.collectionId})`,
            addedAt: sql`${now}`,
          }) as never,
        )
        .from(collectionProducts)
        .where(eq(collectionProducts.productId, sourceId)),
    ),
    db.insert(translations).select(
      db
        .select(copiedRow(translations, { resourceId: sql`${id}`, updatedAt: sql`${now}` }) as never)
        .from(translations)
        .where(sql`${translations.resourceType} = 'product' and ${translations.resourceId} = ${sourceId}`),
    ),
  );

  const [inserted] = await db.batch(statements as [BatchStatement, ...BatchStatement[]]);
  if (((inserted as { meta?: { changes?: number } }).meta?.changes ?? 0) === 0) return null;
  return { id };
}
