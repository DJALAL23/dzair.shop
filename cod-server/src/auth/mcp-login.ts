/**
 * MCP OAuth sign-in relay, reached at the dashboard's `/mcp/oauth/login`.
 *
 * `/authorize` sends a signed-out MCP client's user here (on the dashboard's
 * address, where the session cookie lives). Signed out, the relay sends them
 * to the dashboard's sign-in page and back; signed in, it returns them to
 * `/authorize` on this server with a short-lived ticket for their user id,
 * which `/authorize` checks before showing consent. `next` may only be this
 * server's own `/authorize`, so the relay is never an open redirect.
 */
import { mintLoginTicket } from "../../../cod-shared/lib/login-ticket";
import type { SignInConfig } from "./config";
import type { SignIn } from "./sign-in";

export const MCP_LOGIN_PATH = "/api/auth/mcp-login";
export const DASHBOARD_MCP_LOGIN_PATH = "/mcp/oauth/login";

export async function mcpLogin(request: Request, signIn: SignIn, config: SignInConfig): Promise<Response> {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
  if (!config.ticketSecret) return new Response("MCP OAuth relay not configured", { status: 503 });

  const next = new URL(request.url).searchParams.get("next");
  if (!next || !isOwnAuthorizeUrl(next, config.selfOrigins)) return new Response("Invalid next URL", { status: 400 });

  const session = await signIn.api.getSession({ headers: request.headers }).catch(() => null);
  if (!session?.user) {
    const back = `${DASHBOARD_MCP_LOGIN_PATH}?next=${encodeURIComponent(next)}`;
    return new Response(null, { status: 302, headers: { Location: `/sign-in?next=${encodeURIComponent(back)}` } });
  }

  const target = new URL(next);
  target.searchParams.set("ticket", await mintLoginTicket(config.ticketSecret, session.user.id));
  return new Response(null, { status: 302, headers: { Location: target.toString() } });
}

function isOwnAuthorizeUrl(value: string, selfOrigins: readonly string[]): boolean {
  try {
    const url = new URL(value);
    return selfOrigins.includes(url.origin) && url.pathname === "/authorize" && !url.username && !url.password;
  } catch {
    return false;
  }
}
