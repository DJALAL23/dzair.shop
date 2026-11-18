/**
 * A request the dashboard's host forwards to cod-server's sign-in, signed.
 *
 * The browser only ever talks to the dashboard's own address, so the host in
 * front of it (Cloudflare, Vercel, a VPS) forwards `/api/auth/*` to
 * cod-server. cod-server must know two things the network no longer tells
 * it: that the request really came through that forwarder, and the address
 * of the browser behind it (sign-in rate limits are counted per address).
 *
 * The forwarder signs both with `AUTH_FORWARD_SECRET` (>= 32 bytes, set on
 * the dashboard host and on cod-server): an HMAC-SHA256 over a timestamp,
 * the method, the path with its query, and the client address. cod-server
 * refuses a request whose signature is missing, wrong or older than
 * `FORWARD_MAX_AGE_SECONDS`. The address is only ever read from a request
 * that passed, so a browser can never choose the address it is counted as.
 *
 * Wire shape: `x-wocart-client-ip: <address>` and
 * `x-wocart-forwarded: v1.<unix seconds>.<b64url(hmac)>`.
 */

export const FORWARD_SECRET_MIN_BYTES = 32;
export const FORWARD_MAX_AGE_SECONDS = 60;
export const FORWARDED_CLIENT_IP_HEADER = "x-wocart-client-ip";
export const FORWARDED_SIGNATURE_HEADER = "x-wocart-forwarded";
/** Marks every answer cod-server's sign-in gives: an answer without it came from something else (an older server, a wrong address). */
export const SIGN_IN_ANSWER_HEADER = "x-wocart-sign-in";

const VERSION = "v1";
const DOMAIN = "wocart-forwarded-request.v1";
const IP_PATTERN = /^[0-9a-fA-F.:]{2,45}$/;

export type ForwardRefusal = "missing" | "malformed" | "expired" | "invalid";

export type ForwardCheck = { ok: true; clientIp: string } | { ok: false; reason: ForwardRefusal };

export function isForwardSecret(secret: string | undefined): secret is string {
  return typeof secret === "string" && new TextEncoder().encode(secret).length >= FORWARD_SECRET_MIN_BYTES;
}

export function isClientIp(value: string | undefined | null): value is string {
  return typeof value === "string" && IP_PATTERN.test(value);
}

/** The headers a forwarder adds to the request it sends to `target` on behalf of `clientIp`. */
export async function signForwardedRequest(input: {
  secret: string;
  method: string;
  target: URL;
  clientIp: string;
  now?: number;
}): Promise<Record<string, string>> {
  if (!isForwardSecret(input.secret)) throw new Error("AUTH_FORWARD_SECRET must be at least 32 bytes.");
  if (!isClientIp(input.clientIp)) throw new Error("The client address is not an IP address.");
  const timestamp = Math.floor((input.now ?? Date.now()) / 1000);
  const mac = await hmac(input.secret, message(timestamp, input.method, input.target, input.clientIp));
  return {
    [FORWARDED_CLIENT_IP_HEADER]: input.clientIp,
    [FORWARDED_SIGNATURE_HEADER]: `${VERSION}.${timestamp}.${encodeB64Url(mac)}`,
  };
}

/** Whether `request` came through the forwarder, and for which client address. */
export async function verifyForwardedRequest(input: {
  secret: string;
  request: Request;
  now?: number;
}): Promise<ForwardCheck> {
  const signature = input.request.headers.get(FORWARDED_SIGNATURE_HEADER);
  const clientIp = input.request.headers.get(FORWARDED_CLIENT_IP_HEADER);
  if (!signature) return { ok: false, reason: "missing" };

  const parts = signature.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION || !/^\d{1,12}$/.test(parts[1]!) || !isClientIp(clientIp)) {
    return { ok: false, reason: "malformed" };
  }
  const timestamp = Number(parts[1]);
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - timestamp) > FORWARD_MAX_AGE_SECONDS) return { ok: false, reason: "expired" };

  let given: Uint8Array;
  try {
    given = decodeB64Url(parts[2]!);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const expected = await hmac(input.secret, message(timestamp, input.request.method, new URL(input.request.url), clientIp));
  if (!constantTimeEqual(given, expected)) return { ok: false, reason: "invalid" };
  return { ok: true, clientIp };
}

function message(timestamp: number, method: string, target: URL, clientIp: string): string {
  return [DOMAIN, String(timestamp), method.toUpperCase(), `${target.pathname}${target.search}`, clientIp].join("\n");
}

async function hmac(secret: string, text: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

function encodeB64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeB64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("not base64url");
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
