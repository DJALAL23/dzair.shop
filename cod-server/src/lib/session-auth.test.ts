import { describe, it, expect, beforeAll } from "vitest";
import { verifySessionJwt, type SigningKeys } from "./session-auth";

/**
 * Session-JWT verification for dashboard bearer tokens.
 * Keys are generated per run via WebCrypto (Ed25519), mirroring the
 * better-auth jwt() plugin's default algorithm.
 */

const ENV = {
  BETTER_AUTH_URL: "https://example.com",
  WORKER_SELF_URL: "https://api.example.com/",
};

let privateKey: CryptoKey;
let publicJwk: JsonWebKey & { kid?: string };

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signJwt(payload: Record<string, unknown>, kid = "test-kid"): Promise<string> {
  const header = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid }));
  const body = b64url(JSON.stringify(payload));
  const data = new TextEncoder().encode(`${header}.${body}`);
  const sig = await crypto.subtle.sign({ name: "Ed25519" }, privateKey, data);
  return `${header}.${body}.${b64url(new Uint8Array(sig))}`;
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;
  privateKey = pair.privateKey;
  publicJwk = {
    ...(await crypto.subtle.exportKey("jwk", pair.publicKey)),
    kid: "test-kid",
  } as JsonWebKey & { kid?: string };
});

const keys: SigningKeys = { find: async (kid) => (kid === "test-kid" ? publicJwk : undefined) };

describe("verifySessionJwt", () => {
  it("accepts a valid token and returns its subject", async () => {
    const token = await signJwt({
      sub: "user_1",
      iss: ENV.BETTER_AUTH_URL,
      aud: "https://api.example.com",
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    const payload = await verifySessionJwt(token, ENV, keys);
    expect(payload.sub).toBe("user_1");
  });

  it("rejects an expired token", async () => {
    const token = await signJwt({
      sub: "user_1",
      iss: ENV.BETTER_AUTH_URL,
      aud: "https://api.example.com",
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    await expect(verifySessionJwt(token, ENV, keys)).rejects.toThrow(/expired/i);
  });

  it("rejects a token without an expiry, even signed by the right key", async () => {
    const token = await signJwt({
      sub: "user_1",
      iss: ENV.BETTER_AUTH_URL,
      aud: "https://api.example.com",
    });
    await expect(verifySessionJwt(token, ENV, keys)).rejects.toThrow(/missing exp/i);
  });

  it("rejects a token signed with a different key", async () => {
    const otherPair = (await crypto.subtle.generateKey(
      { name: "Ed25519" },
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair;
    const realVerifyKey = privateKey;
    // sign with wrong key by temporarily swapping
    privateKey = otherPair.privateKey;
    const forged = await signJwt({
      sub: "attacker",
      iss: ENV.BETTER_AUTH_URL,
      aud: "https://api.example.com",
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    privateKey = realVerifyKey;
    await expect(verifySessionJwt(forged, ENV, keys)).rejects.toThrow();
  });

  it("rejects a wrong issuer", async () => {
    const token = await signJwt({
      sub: "user_1",
      iss: "https://evil.example.com",
      aud: "https://api.example.com",
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    await expect(verifySessionJwt(token, ENV, keys)).rejects.toThrow(/issuer/i);
  });

  it("rejects a wrong audience", async () => {
    const token = await signJwt({
      sub: "user_1",
      iss: ENV.BETTER_AUTH_URL,
      aud: "https://wrong-api.example.com",
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    await expect(verifySessionJwt(token, ENV, keys)).rejects.toThrow(/audience/i);
  });

  it("rejects a malformed token", async () => {
    await expect(verifySessionJwt("not-a-jwt", ENV, keys)).rejects.toThrow(/malformed/i);
  });

  it("rejects a token without an issuer or an audience, even signed by the right key", async () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const noIssuer = await signJwt({ sub: "user_1", aud: "https://api.example.com", exp });
    await expect(verifySessionJwt(noIssuer, ENV, keys)).rejects.toThrow(/issuer/i);
    const noAudience = await signJwt({ sub: "user_1", iss: ENV.BETTER_AUTH_URL, exp });
    await expect(verifySessionJwt(noAudience, ENV, keys)).rejects.toThrow(/missing aud/i);
  });

  it("rejects any algorithm but EdDSA, and a token whose key is unknown", async () => {
    const payload = { sub: "user_1", iss: ENV.BETTER_AUTH_URL, aud: "https://api.example.com", exp: Math.floor(Date.now() / 1000) + 600 };
    const valid = await signJwt(payload);
    const [, body, sig] = valid.split(".");
    for (const alg of ["none", "HS256", "RS256"]) {
      const header = b64url(JSON.stringify({ alg, typ: "JWT", kid: "test-kid" }));
      await expect(verifySessionJwt(`${header}.${body}.${sig}`, ENV, keys)).rejects.toThrow(/algorithm/i);
    }
    await expect(verifySessionJwt(await signJwt(payload, "other-kid"), ENV, keys)).rejects.toThrow(/unknown signing key/i);
  });

  it("rejects a token whose header or body is not JSON", async () => {
    await expect(verifySessionJwt("e30.bm90LWpzb24.c2ln", ENV, keys)).rejects.toThrow(/malformed|algorithm/i);
    await expect(verifySessionJwt("bm90LWpzb24.e30.c2ln", ENV, keys)).rejects.toThrow(/malformed/i);
  });
});
