/**
 * The dashboard's sign-in forwarder: the browser signs in at the dashboard's
 * own address, and the dashboard's host passes those requests to cod-server,
 * where sign-in runs on the store's database. Standard Request and Response
 * only, so every host runs the same code (Cloudflare, Vercel, a Node server).
 *
 * - Only `/api/auth/*` and `/mcp/oauth/login` are forwarded, to the one
 *   server set in configuration — never to an address taken from the request.
 * - Each request is signed for the client address the host reports
 *   (`cod-shared/lib/forwarded-request.ts`); the browser's own forwarding
 *   headers are never passed on.
 * - Only the headers sign-in reads go up, only the headers it sets come back,
 *   each cookie on its own line; redirects go back to the browser unfollowed.
 * - An answer without cod-server's sign-in marker is not an answer: the
 *   browser gets 502 and shows that the server cannot be reached, never a
 *   signed-out page.
 */
import {
  SIGN_IN_ANSWER_HEADER,
  isClientIp,
  isForwardSecret,
  signForwardedRequest,
} from "../../../../cod-shared/lib/forwarded-request";

export const MAX_SIGN_IN_BODY_BYTES = 64 * 1024;

const SIGN_IN_PREFIX = "/api/auth/";
const DASHBOARD_MCP_LOGIN = "/mcp/oauth/login";
const SERVER_MCP_LOGIN = "/api/auth/mcp-login";
const METHODS = new Set(["GET", "POST"]);
const REQUEST_HEADERS = ["accept", "accept-language", "content-type", "cookie", "origin", "referer", "user-agent"];
const ANSWER_HEADERS = ["content-type", "location", "set-auth-jwt", "retry-after", "x-retry-after"];

export interface ForwardSettings {
  /** cod-server's origin (COD_SERVER_URL). */
  serverUrl: string | undefined;
  /** AUTH_FORWARD_SECRET, the same value cod-server holds. */
  forwardSecret: string | undefined;
}

export async function forwardSignIn(
  request: Request,
  clientAddress: string | undefined,
  settings: ForwardSettings,
  send: typeof fetch = fetch,
): Promise<Response> {
  const server = serverOrigin(settings.serverUrl);
  if (!server || !isForwardSecret(settings.forwardSecret)) return problem(503, "SIGN_IN_NOT_CONFIGURED", "Sign-in is not configured on this dashboard");
  if (!isClientIp(clientAddress)) return problem(503, "CLIENT_ADDRESS_UNKNOWN", "The dashboard's host did not report the visitor's address");

  const url = new URL(request.url);
  const path = serverPath(url.pathname);
  if (!path) return problem(404, "NOT_FOUND", "Not found");
  if (!METHODS.has(request.method)) return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });

  let body: ArrayBuffer | undefined;
  if (request.method === "POST") {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_SIGN_IN_BODY_BYTES) return problem(413, "PAYLOAD_TOO_LARGE", "The request is too large");
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_SIGN_IN_BODY_BYTES) return problem(413, "PAYLOAD_TOO_LARGE", "The request is too large");
  }

  const target = new URL(`${path}${url.search}`, server);
  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const signed = await signForwardedRequest({ secret: settings.forwardSecret, method: request.method, target, clientIp: clientAddress });
  for (const [name, value] of Object.entries(signed)) headers.set(name, value);

  let answer: Response;
  try {
    answer = await send(target, { method: request.method, headers, body, redirect: "manual" });
  } catch {
    return problem(502, "SIGN_IN_UNREACHABLE", "The store's server cannot be reached");
  }
  if (!answer.headers.has(SIGN_IN_ANSWER_HEADER)) {
    await answer.body?.cancel();
    return problem(502, "SIGN_IN_UNREACHABLE", "The store's server did not answer as sign-in");
  }

  const back = new Headers();
  for (const name of ANSWER_HEADERS) {
    const value = answer.headers.get(name);
    if (value !== null) back.set(name, value);
  }
  for (const cookie of answer.headers.getSetCookie()) back.append("set-cookie", cookie);
  back.set("cache-control", "no-store");
  return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers: back });
}

function serverPath(pathname: string): string | null {
  if (pathname === DASHBOARD_MCP_LOGIN) return SERVER_MCP_LOGIN;
  if (pathname.startsWith(SIGN_IN_PREFIX) && pathname.length > SIGN_IN_PREFIX.length && !pathname.includes("..")) return pathname;
  return null;
}

function serverOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

function problem(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ code, message }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
