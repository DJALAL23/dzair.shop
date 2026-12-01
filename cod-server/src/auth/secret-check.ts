import { symmetricDecrypt } from "better-auth/crypto";

export interface StoredSigningKey {
  id: string;
  privateKey: string;
  createdAt: number;
  expiresAt: number | null;
}

/**
 * Whether `secret` opens the signing key Better Auth would use next: the
 * newest one not expired. "no-key" means there is none, so any secret is
 * safe and the next sign-in makes a key with it.
 */
export async function opensSigningKey(secret: string, keys: readonly StoredSigningKey[], now = Date.now()): Promise<"opens" | "does-not-open" | "no-key"> {
  const live = keys.filter((key) => key.expiresAt === null || key.expiresAt > now).sort((a, b) => b.createdAt - a.createdAt);
  const newest = live[0];
  if (!newest) return "no-key";
  try {
    const opened = await symmetricDecrypt({ key: secret, data: JSON.parse(newest.privateKey) as string });
    const jwk = JSON.parse(opened) as { kty?: string; d?: string };
    return jwk.kty === "OKP" && typeof jwk.d === "string" ? "opens" : "does-not-open";
  } catch {
    return "does-not-open";
  }
}
