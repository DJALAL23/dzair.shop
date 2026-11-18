import { describe, expect, it, vi } from "vitest";
import {
  FORWARDED_CLIENT_IP_HEADER,
  SIGN_IN_ANSWER_HEADER,
  verifyForwardedRequest,
} from "../../../../cod-shared/lib/forwarded-request";
import { MAX_SIGN_IN_BODY_BYTES, forwardSignIn } from "./forward";

const SECRET = "f".repeat(64);
const SETTINGS = { serverUrl: "https://api.shop.dz", forwardSecret: SECRET };
const BROWSER_IP = "197.200.7.9";

type Sent = { url: URL; init: RequestInit };

function server(answer: () => Response = () => marked(new Response("{}", { headers: { "content-type": "application/json" } }))) {
  const sent: Sent[] = [];
  const send = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: new URL(String(url)), init: init ?? {} });
    return answer();
  }) as unknown as typeof fetch;
  return { send, sent };
}

function marked(res: Response): Response {
  res.headers.set(SIGN_IN_ANSWER_HEADER, "v1");
  return res;
}

function browser(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  return new Request(`https://app.shop.dz${path}`, init);
}

describe("the sign-in forwarder", () => {
  it("stays closed without a server address, a strong secret or the visitor's address", async () => {
    const { send } = server();
    for (const settings of [{ ...SETTINGS, serverUrl: undefined }, { ...SETTINGS, serverUrl: "ftp://api.shop.dz" }, { ...SETTINGS, forwardSecret: "short" }]) {
      const res = await forwardSignIn(browser("/api/auth/get-session"), BROWSER_IP, settings, send);
      expect(res.status).toBe(503);
      expect((await res.json()).code).toBe("SIGN_IN_NOT_CONFIGURED");
    }
    for (const address of [undefined, "", "unknown", "<script>"]) {
      const res = await forwardSignIn(browser("/api/auth/get-session"), address, SETTINGS, send);
      expect(res.status, String(address)).toBe(503);
      expect((await res.json()).code).toBe("CLIENT_ADDRESS_UNKNOWN");
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("forwards sign-in and the MCP relay to the configured server only, query included", async () => {
    const { send, sent } = server();
    await forwardSignIn(browser("/api/auth/get-session?disableRefresh=true", { headers: { host: "attacker.example" } }), BROWSER_IP, SETTINGS, send);
    await forwardSignIn(browser("/mcp/oauth/login?next=https%3A%2F%2Fapi.shop.dz%2Fauthorize"), BROWSER_IP, SETTINGS, send);
    expect(sent.map((s) => s.url.toString())).toEqual([
      "https://api.shop.dz/api/auth/get-session?disableRefresh=true",
      "https://api.shop.dz/api/auth/mcp-login?next=https%3A%2F%2Fapi.shop.dz%2Fauthorize",
    ]);
  });

  it("forwards nothing else, and only GET and POST", async () => {
    const { send } = server();
    for (const path of ["/api/orders", "/api/auth", "/api/auth/", "/api/authx/sign-in", "/mcp/oauth/login/x", "/sign-in"]) {
      expect((await forwardSignIn(browser(path), BROWSER_IP, SETTINGS, send)).status, path).toBe(404);
    }
    for (const method of ["PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expect((await forwardSignIn(browser("/api/auth/sign-out", { method }), BROWSER_IP, SETTINGS, send)).status, method).toBe(405);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("passes only what sign-in reads, signed for the address the host reported", async () => {
    const { send, sent } = server();
    await forwardSignIn(
      browser("/api/auth/sign-in/email", {
        method: "POST",
        body: '{"email":"a@shop.dz","password":"p"}',
        headers: {
          "content-type": "application/json",
          cookie: "__Secure-better-auth.session_token=abc",
          origin: "https://app.shop.dz",
          "user-agent": "Mozilla/5.0",
          "accept-language": "ar",
          "x-forwarded-for": "6.6.6.6",
          "cf-connecting-ip": "6.6.6.6",
          [FORWARDED_CLIENT_IP_HEADER]: "6.6.6.6",
          "x-wocart-forwarded": "v1.0.forged",
          authorization: "Bearer stolen",
        },
      }),
      BROWSER_IP,
      SETTINGS,
      send,
    );
    const { url, init } = sent[0]!;
    const headers = new Headers(init.headers);
    expect([...headers.keys()].sort()).toEqual(
      ["accept-language", "content-type", "cookie", "origin", "user-agent", FORWARDED_CLIENT_IP_HEADER, "x-wocart-forwarded"].sort(),
    );
    expect(headers.get(FORWARDED_CLIENT_IP_HEADER)).toBe(BROWSER_IP);
    expect(init.redirect).toBe("manual");
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe('{"email":"a@shop.dz","password":"p"}');
    const check = await verifyForwardedRequest({ secret: SECRET, request: new Request(url, { method: "POST", headers }) });
    expect(check).toEqual({ ok: true, clientIp: BROWSER_IP });
  });

  it("refuses a body larger than sign-in ever needs", async () => {
    const { send } = server();
    const big = "x".repeat(MAX_SIGN_IN_BODY_BYTES + 1);
    expect((await forwardSignIn(browser("/api/auth/sign-in/email", { method: "POST", body: big }), BROWSER_IP, SETTINGS, send)).status).toBe(413);
    const lying = browser("/api/auth/sign-in/email", { method: "POST", body: big, headers: { "content-length": "10" } });
    expect((await forwardSignIn(lying, BROWSER_IP, SETTINGS, send)).status).toBe(413);
    expect(send).not.toHaveBeenCalled();
  });

  it("gives back the status, each cookie, the JWT and redirects as they are, and nothing else", async () => {
    const answer = new Response(null, { status: 302 });
    answer.headers.append("set-cookie", "__Secure-better-auth.session_token=a; Path=/; HttpOnly; Secure; SameSite=Lax");
    answer.headers.append("set-cookie", "__Secure-better-auth.dont_remember=b; Path=/; HttpOnly; Secure; SameSite=Lax");
    answer.headers.set("location", "/sign-in?next=%2Fmcp%2Foauth%2Flogin");
    answer.headers.set("set-auth-jwt", "header.payload.sig");
    answer.headers.set("access-control-allow-origin", "*");
    answer.headers.set("access-control-allow-credentials", "true");
    answer.headers.set("content-encoding", "gzip");
    answer.headers.set("server", "cloudflare");
    answer.headers.set("cache-control", "public, max-age=3600");
    const { send } = server(() => marked(answer));
    const res = await forwardSignIn(browser("/mcp/oauth/login?next=x"), BROWSER_IP, SETTINGS, send);
    expect(res.status).toBe(302);
    expect(res.headers.getSetCookie()).toEqual([
      "__Secure-better-auth.session_token=a; Path=/; HttpOnly; Secure; SameSite=Lax",
      "__Secure-better-auth.dont_remember=b; Path=/; HttpOnly; Secure; SameSite=Lax",
    ]);
    expect(res.headers.get("location")).toBe("/sign-in?next=%2Fmcp%2Foauth%2Flogin");
    expect(res.headers.get("set-auth-jwt")).toBe("header.payload.sig");
    expect(res.headers.get("cache-control")).toBe("no-store");
    for (const name of ["access-control-allow-origin", "access-control-allow-credentials", "content-encoding", "server", SIGN_IN_ANSWER_HEADER]) {
      expect(res.headers.has(name), name).toBe(false);
    }
  });

  it("passes a refusal and its retry delay through", async () => {
    const { send } = server(() => marked(new Response('{"message":"Too many requests"}', { status: 429, headers: { "x-retry-after": "9", "content-type": "application/json" } })));
    const res = await forwardSignIn(browser("/api/auth/sign-in/email", { method: "POST", body: "{}" }), BROWSER_IP, SETTINGS, send);
    expect(res.status).toBe(429);
    expect(res.headers.get("x-retry-after")).toBe("9");
    expect(await res.text()).toBe('{"message":"Too many requests"}');
  });

  it("answers 502, never a signed-out page, when the server cannot be reached or is not sign-in", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const unreachable = await forwardSignIn(browser("/api/auth/get-session"), BROWSER_IP, SETTINGS, down);
    expect(unreachable.status).toBe(502);
    expect((await unreachable.json()).code).toBe("SIGN_IN_UNREACHABLE");

    const olderServer = server(() => new Response('{"error":"Missing authorization","code":"MISSING_API_KEY"}', { status: 401 }));
    const res = await forwardSignIn(browser("/api/auth/get-session"), BROWSER_IP, SETTINGS, olderServer.send);
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("SIGN_IN_UNREACHABLE");
  });
});
