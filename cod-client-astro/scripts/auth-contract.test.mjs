import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const APP = required("AUTH_CONTRACT_APP").replace(/\/+$/, "");
const API = required("AUTH_CONTRACT_API").replace(/\/+$/, "");
const EMAIL = required("AUTH_CONTRACT_EMAIL");
const PASSWORD = required("AUTH_CONTRACT_PASSWORD");
const DRILL = process.env.AUTH_CONTRACT_DRILL;
const DRILL_FILE = process.env.AUTH_CONTRACT_DRILL_FILE ?? join(tmpdir(), "wocart-auth-contract-session.json");
const SECURE = APP.startsWith("https://");

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}. The contract needs AUTH_CONTRACT_APP (the dashboard origin), AUTH_CONTRACT_API (the API origin), AUTH_CONTRACT_EMAIL and AUTH_CONTRACT_PASSWORD (an active admin).`);
  return value;
}

const json = { "Content-Type": "application/json", Origin: APP };

function cookiesOf(res) {
  return res.headers.getSetCookie();
}

function cookieHeader(setCookies) {
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

function cookieNamed(setCookies, name) {
  return setCookies.find((c) => new RegExp(`^(__Secure-)?better-auth\\.${name}=`).test(c));
}

function jwtPayload(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
}

async function patiently(send) {
  for (let attempt = 0; ; attempt++) {
    const res = await send();
    if (res.status !== 429 || attempt >= 6) return res;
    const seconds = Number(res.headers.get("x-retry-after") ?? res.headers.get("retry-after")) || 5;
    await new Promise((resolve) => setTimeout(resolve, Math.min(seconds, 30) * 1000));
  }
}

async function signIn(email, password, origin = APP) {
  return patiently(() =>
    fetch(`${APP}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { ...json, Origin: origin },
      body: JSON.stringify({ email, password }),
    }),
  );
}

async function session(cookie) {
  const res = await fetch(`${APP}/api/auth/get-session`, { headers: cookie ? { cookie } : {} });
  return { res, body: await res.json().catch(() => undefined), jwt: res.headers.get("set-auth-jwt") };
}

async function signedIn(email = EMAIL, password = PASSWORD) {
  const res = await signIn(email, password);
  assert.equal(res.status, 200, `sign-in as ${email} answered ${res.status}`);
  const cookie = cookieHeader(cookiesOf(res));
  const { jwt } = await session(cookie);
  assert.ok(jwt, "get-session issues a JWT");
  return { cookie, jwt };
}

if (DRILL === "save" || DRILL === "check") {
  describe(`session drill (${DRILL})`, () => {
    test(DRILL === "save" ? "sign in and keep the session" : "the kept session still works", async () => {
      if (DRILL === "save") {
        const { cookie } = await signedIn();
        writeFileSync(DRILL_FILE, JSON.stringify({ cookie }));
        return;
      }
      const { cookie } = JSON.parse(readFileSync(DRILL_FILE, "utf8"));
      const { res, body, jwt } = await session(cookie);
      assert.equal(res.status, 200);
      assert.equal(body?.user?.email, EMAIL, "the session from before is still signed in");
      assert.ok(jwt, "and still gets a JWT");
      const api = await fetch(`${API}/api/users`, { headers: { Authorization: `Bearer ${jwt}` } });
      assert.equal(api.status, 200, "the API accepts the new JWT");
    });
  });
} else {
  describe("sign-in contract", () => {
    let admin;

    before(async () => {
      admin = await signedIn();
    });

    test("no cookie: get-session answers null", async () => {
      const { res, body, jwt } = await session();
      assert.equal(res.status, 200);
      assert.equal(body, null);
      assert.equal(jwt, null);
    });

    test("a wrong password is refused and sets no cookie", async () => {
      const res = await signIn(EMAIL, `${PASSWORD}-wrong`);
      assert.equal(res.status, 401);
      assert.equal((await res.json()).code, "INVALID_EMAIL_OR_PASSWORD");
      assert.deepEqual(cookiesOf(res), []);
    });

    test("sign-up is turned off", async () => {
      const res = await patiently(() =>
        fetch(`${APP}/api/auth/sign-up/email`, {
          method: "POST",
          headers: json,
          body: JSON.stringify({ email: `nobody-${Date.now()}@example.com`, password: "A-long-password-1234", name: "Nobody" }),
        }),
      );
      assert.equal(res.status, 400);
      assert.equal((await res.json()).code, "EMAIL_PASSWORD_SIGN_UP_DISABLED");
    });

    test("a request from a foreign origin is refused", async () => {
      const res = await signIn(EMAIL, PASSWORD, "https://attacker.example");
      assert.equal(res.status, 403);
      assert.equal((await res.json()).code, "INVALID_ORIGIN");
      assert.deepEqual(cookiesOf(res), []);
    });

    test("sign-in sets first-party session cookies with the safe attributes", async () => {
      const res = await signIn(EMAIL, PASSWORD);
      assert.equal(res.status, 200);
      const setCookies = cookiesOf(res);
      const token = cookieNamed(setCookies, "session_token");
      assert.ok(token, "a session_token cookie");
      assert.equal(cookieNamed(setCookies, "session_data"), undefined, "no cookie cache: every session check asks the server");
      for (const cookie of setCookies) {
        const attrs = cookie.split(";").slice(1).map((a) => a.trim().toLowerCase());
        assert.ok(attrs.includes("httponly"), `${cookie.split("=")[0]} is HttpOnly`);
        assert.ok(attrs.includes("samesite=lax"), `${cookie.split("=")[0]} is SameSite=Lax`);
        assert.ok(attrs.includes("path=/"), `${cookie.split("=")[0]} is Path=/`);
        assert.ok(!attrs.some((a) => a.startsWith("domain=")), `${cookie.split("=")[0]} is host-only`);
        assert.equal(attrs.includes("secure"), SECURE, `${cookie.split("=")[0]} is Secure on https only`);
      }
    });

    test("no cookie and no session reply carries the user's API key", async () => {
      const res = await signIn(EMAIL, PASSWORD);
      const setCookies = cookiesOf(res);
      const signInBody = await res.text();
      const users = await (await fetch(`${API}/api/users`, { headers: { Authorization: `Bearer ${admin.jwt}` } })).json();
      const apiKey = users.data.find((u) => u.email === EMAIL)?.apiKey;
      for (const cookie of setCookies) {
        const value = decodeURIComponent(cookie.split(";")[0].split("=").slice(1).join("="));
        const decoded = Buffer.from(value.split(".")[0], "base64url").toString("utf8");
        assert.doesNotMatch(decoded, /apiKey/i, `${cookie.split("=")[0]} holds no apiKey field`);
        if (apiKey) assert.ok(!decoded.includes(apiKey) && !value.includes(apiKey), `${cookie.split("=")[0]} holds no API key`);
      }
      assert.doesNotMatch(signInBody, /apiKey/i, "the sign-in reply holds no apiKey field");
      const { body } = await session(cookieHeader(setCookies));
      assert.doesNotMatch(JSON.stringify(body), /apiKey/i, "the session reply holds no apiKey field");
    });

    test("get-session returns the identity, its scopes and a JWT for the API", async () => {
      const { res, body, jwt } = await session(admin.cookie);
      assert.equal(res.status, 200);
      assert.equal(body.user.email, EMAIL);
      assert.equal(body.user.role, "admin");
      assert.equal(body.user.status, "active");
      assert.deepEqual(body.scopes, ["*"]);
      assert.ok(jwt);
      const payload = jwtPayload(jwt);
      assert.deepEqual(Object.keys(payload).sort(), ["aud", "email", "exp", "iat", "id", "iss", "role", "sub"]);
      assert.equal(payload.iss, new URL(APP).origin);
      assert.equal(payload.aud, new URL(API).origin);
      assert.equal(payload.sub, body.user.id);
      assert.ok(payload.exp > payload.iat && payload.exp - payload.iat <= 15 * 60);
    });

    test("the API accepts that JWT and refuses a call without one", async () => {
      const ok = await fetch(`${API}/api/users`, { headers: { Authorization: `Bearer ${admin.jwt}` } });
      assert.equal(ok.status, 200);
      const none = await fetch(`${API}/api/users`);
      assert.equal(none.status, 401);
      const forged = admin.jwt.slice(0, -4) + (admin.jwt.endsWith("AAAA") ? "BBBB" : "AAAA");
      const bad = await fetch(`${API}/api/users`, { headers: { Authorization: `Bearer ${forged}` } });
      assert.equal(bad.status, 401);
    });

    test("the public signing keys are published without any private part", async () => {
      const res = await fetch(`${APP}/api/auth/jwks`);
      assert.equal(res.status, 200);
      const { keys } = await res.json();
      assert.ok(keys.length >= 1);
      for (const key of keys) {
        assert.ok(key.kid);
        assert.equal(key.d, undefined, "no private key material");
      }
    });

    test("the token endpoint stays turned off", async () => {
      const res = await fetch(`${APP}/api/auth/token`, { headers: { cookie: admin.cookie } });
      assert.equal(res.status, 404);
    });

    test("the password-reset link hands its token to the form page only", async () => {
      const res = await fetch(`${APP}/reset-password/abc123?callbackURL=https://attacker.example`, { redirect: "manual" });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get("location"), "/reset-password?token=abc123");
    });

    describe("MCP sign-in relay", () => {
      let authorizeUrl;

      before(async () => {
        const reg = await fetch(`${API}/oauth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: "auth-contract",
            redirect_uris: ["http://localhost:9/callback"],
            token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
          }),
        });
        assert.equal(reg.status, 201, `client registration answered ${reg.status}`);
        const client = await reg.json();
        const verifier = randomBytes(32).toString("base64url");
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        const url = new URL(`${API}/authorize`);
        url.search = new URLSearchParams({
          response_type: "code",
          client_id: client.client_id,
          redirect_uri: "http://localhost:9/callback",
          code_challenge: challenge,
          code_challenge_method: "S256",
          state: "contract",
          scope: "products:read",
        }).toString();
        authorizeUrl = url.toString();
      });

      test("refuses a missing or foreign next URL", async () => {
        const none = await fetch(`${APP}/mcp/oauth/login`, { redirect: "manual", headers: { cookie: admin.cookie } });
        assert.equal(none.status, 400);
        const foreign = await fetch(`${APP}/mcp/oauth/login?next=${encodeURIComponent("https://attacker.example/authorize")}`, {
          redirect: "manual",
          headers: { cookie: admin.cookie },
        });
        assert.equal(foreign.status, 400);
        const otherPath = await fetch(`${APP}/mcp/oauth/login?next=${encodeURIComponent(`${API}/api/users`)}`, {
          redirect: "manual",
          headers: { cookie: admin.cookie },
        });
        assert.equal(otherPath.status, 400);
      });

      test("signed out, sends the user to sign in first", async () => {
        const res = await fetch(`${APP}/mcp/oauth/login?next=${encodeURIComponent(authorizeUrl)}`, { redirect: "manual" });
        assert.equal(res.status, 302);
        const location = res.headers.get("location");
        assert.ok(location.startsWith("/sign-in?next="), location);
        assert.equal(new URL(location, APP).searchParams.get("next"), `/mcp/oauth/login?next=${encodeURIComponent(authorizeUrl)}`);
      });

      test("signed in, returns to authorize with a ticket that the API accepts", async () => {
        const res = await fetch(`${APP}/mcp/oauth/login?next=${encodeURIComponent(authorizeUrl)}`, {
          redirect: "manual",
          headers: { cookie: admin.cookie },
        });
        assert.equal(res.status, 302);
        const back = new URL(res.headers.get("location"));
        assert.equal(back.origin, new URL(API).origin);
        assert.equal(back.pathname, "/authorize");
        assert.match(back.searchParams.get("ticket") ?? "", /^v1\./);
        const consent = await fetch(back, { redirect: "manual" });
        assert.equal(consent.status, 200, `authorize with the ticket answered ${consent.status} ${consent.headers.get("location") ?? ""}`);
        assert.match(await consent.text(), /name="ticket"/);
      });
    });

    describe("a turned-off team member", () => {
      const email = `contract-staff-${Date.now()}@example.com`;
      let staffId;
      let staffPassword;

      before(async () => {
        const res = await fetch(`${API}/api/users`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin.jwt}` },
          body: JSON.stringify({ email, name: "Contract Staff", role: "staff", scopes: [] }),
        });
        assert.equal(res.status, 201, `creating the staff member answered ${res.status}`);
        const body = await res.json();
        staffId = body.data.id;
        staffPassword = body.tempPassword;
        assert.ok(staffId && staffPassword, "the API returns the new member and a temporary password");
      });

      after(async () => {
        if (!staffId) return;
        await fetch(`${API}/api/users/${staffId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin.jwt}` },
          body: JSON.stringify({ status: "inactive" }),
        });
      });

      test("loses the open session and cannot sign in again", async () => {
        const staff = await signedIn(email, staffPassword);
        const before = await session(staff.cookie);
        assert.equal(before.body.user.email, email);
        assert.deepEqual(before.body.scopes, []);

        const off = await fetch(`${API}/api/users/${staffId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin.jwt}` },
          body: JSON.stringify({ status: "inactive" }),
        });
        assert.equal(off.status, 200);

        const afterOff = await session(staff.cookie);
        assert.ok(afterOff.body?.user == null, "the open session no longer signs in");
        assert.equal(afterOff.jwt, null, "and gets no JWT");

        const again = await signIn(email, staffPassword);
        assert.notEqual(again.status, 200, "signing in again is refused");
        assert.deepEqual(cookieNamed(cookiesOf(again), "session_token"), undefined);
      });
    });

    test("sign-out ends the session", async () => {
      const { cookie } = await signedIn();
      const out = await patiently(() => fetch(`${APP}/api/auth/sign-out`, { method: "POST", headers: { ...json, cookie }, body: "{}" }));
      assert.equal(out.status, 200);
      const { body } = await session(cookie);
      assert.equal(body, null);
    });
  });
}
