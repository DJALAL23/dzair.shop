import { describe, expect, it } from "vitest";
import {
  FORWARD_MAX_AGE_SECONDS,
  FORWARDED_CLIENT_IP_HEADER,
  FORWARDED_SIGNATURE_HEADER,
  isForwardSecret,
  signForwardedRequest,
  verifyForwardedRequest,
} from "./forwarded-request";

const SECRET = "0123456789abcdef0123456789abcdef";
const NOW = Date.UTC(2026, 10, 18, 12, 0, 0);
const TARGET = new URL("https://api.shop.dz/api/auth/sign-in/email?x=1");

async function forwarded(overrides: { method?: string; url?: string; headers?: Record<string, string>; clientIp?: string; signedAt?: number } = {}) {
  const headers = await signForwardedRequest({
    secret: SECRET,
    method: "POST",
    target: TARGET,
    clientIp: overrides.clientIp ?? "197.200.1.7",
    now: overrides.signedAt ?? NOW,
  });
  return new Request(overrides.url ?? TARGET.toString(), {
    method: overrides.method ?? "POST",
    headers: { ...headers, ...overrides.headers },
  });
}

const check = (request: Request, now = NOW, secret = SECRET) => verifyForwardedRequest({ secret, request, now });

describe("a forwarded sign-in request", () => {
  it("passes with its signature and gives the client address", async () => {
    expect(await check(await forwarded())).toEqual({ ok: true, clientIp: "197.200.1.7" });
  });

  it("accepts an IPv6 client address", async () => {
    expect(await check(await forwarded({ clientIp: "2001:db8::42" }))).toEqual({ ok: true, clientIp: "2001:db8::42" });
  });

  it("is refused without a signature, even with a client address", async () => {
    const request = new Request(TARGET, { method: "POST", headers: { [FORWARDED_CLIENT_IP_HEADER]: "197.200.1.7" } });
    expect(await check(request)).toEqual({ ok: false, reason: "missing" });
  });

  it("is refused when the client address is changed after signing", async () => {
    const request = await forwarded({ headers: { [FORWARDED_CLIENT_IP_HEADER]: "10.0.0.9" } });
    expect(await check(request)).toEqual({ ok: false, reason: "invalid" });
  });

  it("is refused for another path, another query or another method", async () => {
    expect(await check(await forwarded({ url: "https://api.shop.dz/api/auth/request-password-reset?x=1" }))).toEqual({ ok: false, reason: "invalid" });
    expect(await check(await forwarded({ url: "https://api.shop.dz/api/auth/sign-in/email?x=2" }))).toEqual({ ok: false, reason: "invalid" });
    expect(await check(await forwarded({ method: "PUT" }))).toEqual({ ok: false, reason: "invalid" });
  });

  it("does not depend on the host the request reached", async () => {
    expect(await check(await forwarded({ url: "http://127.0.0.1:8787/api/auth/sign-in/email?x=1" }))).toEqual({ ok: true, clientIp: "197.200.1.7" });
  });

  it("is refused with another secret", async () => {
    expect(await check(await forwarded(), NOW, "fedcba9876543210fedcba9876543210")).toEqual({ ok: false, reason: "invalid" });
  });

  it("is accepted within the allowed age and refused past it, either way", async () => {
    const edge = FORWARD_MAX_AGE_SECONDS * 1000;
    expect((await check(await forwarded({ signedAt: NOW - edge }))).ok).toBe(true);
    expect(await check(await forwarded({ signedAt: NOW - edge - 1000 }))).toEqual({ ok: false, reason: "expired" });
    expect(await check(await forwarded({ signedAt: NOW + edge + 1000 }))).toEqual({ ok: false, reason: "expired" });
  });

  it("is refused when the signature or the address is malformed", async () => {
    const good = (await forwarded()).headers.get(FORWARDED_SIGNATURE_HEADER)!;
    const [, timestamp, mac] = good.split(".");
    for (const signature of [`v2.${timestamp}.${mac}`, `v1.${timestamp}`, `v1.soon.${mac}`, `v1.${timestamp}.${mac}!`, `v1.${timestamp}.${mac}.x`]) {
      const request = new Request(TARGET, { method: "POST", headers: { [FORWARDED_SIGNATURE_HEADER]: signature, [FORWARDED_CLIENT_IP_HEADER]: "197.200.1.7" } });
      expect((await check(request)).ok, signature).toBe(false);
    }
    const noIp = new Request(TARGET, { method: "POST", headers: { [FORWARDED_SIGNATURE_HEADER]: good } });
    expect(await check(noIp)).toEqual({ ok: false, reason: "malformed" });
    const htmlIp = new Request(TARGET, { method: "POST", headers: { [FORWARDED_SIGNATURE_HEADER]: good, [FORWARDED_CLIENT_IP_HEADER]: "<script>" } });
    expect(await check(htmlIp)).toEqual({ ok: false, reason: "malformed" });
  });

  it("is never signed with a short secret or for something that is not an address", async () => {
    await expect(signForwardedRequest({ secret: "short", method: "GET", target: TARGET, clientIp: "1.2.3.4" })).rejects.toThrow(/32 bytes/);
    await expect(signForwardedRequest({ secret: SECRET, method: "GET", target: TARGET, clientIp: "unknown" })).rejects.toThrow(/IP address/);
    expect(isForwardSecret(undefined)).toBe(false);
    expect(isForwardSecret("x".repeat(31))).toBe(false);
    expect(isForwardSecret("x".repeat(32))).toBe(true);
  });
});
