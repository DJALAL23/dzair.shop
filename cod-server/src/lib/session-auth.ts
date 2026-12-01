/**
 * Session-JWT verification for dashboard-originated API calls.
 *
 * The dashboard's session check issues a short-lived JWT (Better Auth's jwt()
 * plugin, Ed25519) that the browser sends as `Authorization: Bearer`. The
 * public keys live in the store's own D1 (`jwkss`), next to the private keys
 * that signed them, so a token is checked against the database directly.
 * A key stays valid for the same grace period Better Auth publishes it for
 * after it expires, so tokens signed just before a rotation keep working.
 */
import { eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import { jwkss } from "@/db/schema";

interface JwtHeader {
  alg?: string;
  kid?: string;
}

export interface SessionJwtPayload {
  sub: string;
  exp?: number;
  iss?: string;
  aud?: string | string[];
}

interface Env {
  BETTER_AUTH_URL: string;
  WORKER_SELF_URL: string;
}

/** Where a token's signing key is looked up by its `kid`. */
export interface SigningKeys {
  find(kid: string): Promise<JsonWebKey | undefined>;
}

export const SIGNING_KEY_GRACE_MS = 30 * 24 * 60 * 60 * 1000;
const KEY_CACHE_MS = 5 * 60 * 1000;
const keyCache = new Map<string, { jwk: JsonWebKey; until: number }>();

/** The store's signing keys, read from D1 and kept for a few minutes per key. */
export function signingKeysIn(db: AppDb, now: () => number = Date.now): SigningKeys {
  return {
    async find(kid) {
      const cached = keyCache.get(kid);
      if (cached && cached.until > now()) return cached.jwk;
      const row = await db
        .select({ publicKey: jwkss.publicKey, expiresAt: jwkss.expiresAt, alg: jwkss.alg, crv: jwkss.crv })
        .from(jwkss)
        .where(eq(jwkss.id, kid))
        .get();
      if (!row) return undefined;
      if ((row.alg ?? "EdDSA") !== "EdDSA" || (row.crv ?? "Ed25519") !== "Ed25519") return undefined;
      if (row.expiresAt && row.expiresAt.getTime() + SIGNING_KEY_GRACE_MS <= now()) return undefined;
      const jwk = publicEd25519Key(row.publicKey);
      if (jwk) keyCache.set(kid, { jwk, until: now() + KEY_CACHE_MS });
      return jwk;
    },
  };
}

function publicEd25519Key(stored: string): JsonWebKey | undefined {
  try {
    const parsed = JSON.parse(stored) as JsonWebKey;
    if (parsed.kty !== "OKP" || parsed.crv !== "Ed25519" || typeof parsed.x !== "string" || "d" in parsed) return undefined;
    return { kty: "OKP", crv: "Ed25519", x: parsed.x };
  } catch {
    return undefined;
  }
}

function authBaseUrl(env: Env): string {
  return env.BETTER_AUTH_URL.replace(/\/api\/auth\/?$/, "").replace(/\/+$/, "");
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function verifySessionJwt(token: string, env: Env, keys: SigningKeys): Promise<SessionJwtPayload> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");

  let header: JwtHeader;
  let payload: SessionJwtPayload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0]))) as JwtHeader;
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]))) as SessionJwtPayload;
  } catch {
    throw new Error("Malformed JWT");
  }
  if (header.alg !== "EdDSA") throw new Error(`Unsupported JWT algorithm: ${String(header.alg)}`);
  if (!header.kid) throw new Error("JWT header missing kid");

  const jwk = await keys.find(header.kid);
  if (!jwk) throw new Error(`Unknown signing key: ${header.kid}`);

  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    { name: "Ed25519" },
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) throw new Error("Invalid signature");

  if (!payload.sub) throw new Error("JWT missing sub");
  if (typeof payload.exp !== "number") throw new Error("JWT missing exp");
  if (Date.now() / 1000 > payload.exp) throw new Error("Token expired");

  if (payload.iss !== authBaseUrl(env)) throw new Error(`Invalid issuer: ${String(payload.iss)}`);

  if (!payload.aud) throw new Error("JWT missing aud");
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const selfBase = (env.WORKER_SELF_URL ?? "").replace(/\/+$/, "");
  const selfHttp = selfBase.replace(/^https:/, "http:");
  const appOrigin = authBaseUrl(env);
  const acceptable = new Set([
    ...(selfBase ? [selfBase, `${selfBase}/`, `${selfBase}/mcp`] : []),
    ...(selfHttp && selfHttp !== selfBase ? [selfHttp, `${selfHttp}/`] : []),
    appOrigin,
  ]);
  if (!auds.some((a) => acceptable.has(String(a)))) {
    throw new Error(`Invalid audience: ${auds.join(", ")}`);
  }

  return payload;
}
