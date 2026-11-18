/**
 * The dashboard's signing keys, read from the store's own D1: a live key and
 * one expired within Better Auth's grace period verify, anything else does
 * not, and a key read once is kept for a few minutes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestD1, type TestD1 } from "@/test-utils/d1";
import { jwkss } from "@/db/schema";
import { SIGNING_KEY_GRACE_MS, signingKeysIn } from "./session-auth";

let d1: TestD1;
const NOW = Date.UTC(2026, 10, 18, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const X = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";
const publicKey = (extra: Record<string, unknown> = {}) => JSON.stringify({ kty: "OKP", crv: "Ed25519", x: X, ...extra });

beforeAll(async () => {
  d1 = await createTestD1();
  const row = (id: string, values: Partial<typeof jwkss.$inferInsert>) => ({
    id,
    publicKey: publicKey(),
    privateKey: "encrypted",
    createdAt: new Date(NOW - 60 * DAY),
    alg: "EdDSA",
    crv: "Ed25519",
    ...values,
  });
  await d1.db.insert(jwkss).values([
    row("live", {}),
    row("live-legacy", { alg: null, crv: null }),
    row("in-grace", { expiresAt: new Date(NOW - 10 * DAY) }),
    row("past-grace", { expiresAt: new Date(NOW - SIGNING_KEY_GRACE_MS - 1) }),
    row("rsa", { alg: "RS256", crv: null }),
    row("with-private-part", { publicKey: publicKey({ d: "secret" }) }),
    row("not-json", { publicKey: "{oops" }),
    row("cached", {}),
  ]);
});

afterAll(async () => {
  await d1?.dispose();
});

describe("the store's signing keys", () => {
  const keys = () => signingKeysIn(d1.db, () => NOW);

  it("give a live key, also one from before alg and crv were recorded, as its public part only", async () => {
    expect(await keys().find("live")).toEqual({ kty: "OKP", crv: "Ed25519", x: X });
    expect(await keys().find("live-legacy")).toEqual({ kty: "OKP", crv: "Ed25519", x: X });
  });

  it("give a key expired within the grace period, and not one past it", async () => {
    expect(await keys().find("in-grace")).toBeDefined();
    expect(await keys().find("past-grace")).toBeUndefined();
  });

  it("refuse an unknown key, another algorithm, a row holding a private part and a broken row", async () => {
    for (const kid of ["nope", "rsa", "with-private-part", "not-json"]) {
      expect(await keys().find(kid), kid).toBeUndefined();
    }
  });

  it("keep a key for a few minutes, then read it again", async () => {
    expect(await keys().find("cached")).toBeDefined();
    await d1.raw.prepare("DELETE FROM jwkss WHERE id = 'cached'").run();
    expect(await signingKeysIn(d1.db, () => NOW + 4 * 60 * 1000).find("cached")).toBeDefined();
    expect(await signingKeysIn(d1.db, () => NOW + 6 * 60 * 1000).find("cached")).toBeUndefined();
  });
});
