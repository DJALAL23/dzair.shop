import { beforeAll, describe, expect, it } from "vitest";
import { symmetricEncrypt } from "better-auth/crypto";
import { opensSigningKey, type StoredSigningKey } from "./secret-check";

const RIGHT = "r".repeat(64);
const WRONG = "w".repeat(64);
const NOW = Date.UTC(2026, 10, 18);
let privateJwk: string;

async function stored(id: string, secret: string, createdAt: number, expiresAt: number | null = null): Promise<StoredSigningKey> {
  return { id, privateKey: JSON.stringify(await symmetricEncrypt({ key: secret, data: privateJwk })), createdAt, expiresAt };
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  privateJwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
});

describe("whether a secret opens the store's signing key", () => {
  it("opens with the secret that made it, not with another", async () => {
    const keys = [await stored("k1", RIGHT, NOW - 1000)];
    expect(await opensSigningKey(RIGHT, keys, NOW)).toBe("opens");
    expect(await opensSigningKey(WRONG, keys, NOW)).toBe("does-not-open");
  });

  it("judges the key Better Auth signs with next: the newest one not expired", async () => {
    const keys = [
      await stored("old", WRONG, NOW - 3000),
      await stored("newest", RIGHT, NOW - 1000),
      await stored("expired-newer", WRONG, NOW - 500, NOW - 1),
    ];
    expect(await opensSigningKey(RIGHT, keys, NOW)).toBe("opens");
    expect(await opensSigningKey(WRONG, keys, NOW)).toBe("does-not-open");
  });

  it("says when there is no key yet, so any secret is safe", async () => {
    expect(await opensSigningKey(RIGHT, [], NOW)).toBe("no-key");
    expect(await opensSigningKey(RIGHT, [await stored("gone", RIGHT, NOW - 2000, NOW - 1000)], NOW)).toBe("no-key");
  });

  it("never takes a broken row for an open one", async () => {
    expect(await opensSigningKey(RIGHT, [{ id: "x", privateKey: "{oops", createdAt: NOW, expiresAt: null }], NOW)).toBe("does-not-open");
    const notAKey = { id: "y", privateKey: JSON.stringify(await symmetricEncrypt({ key: RIGHT, data: '{"hello":1}' })), createdAt: NOW, expiresAt: null };
    expect(await opensSigningKey(RIGHT, [notAKey], NOW)).toBe("does-not-open");
  });
});
