import type { APIContext, APIRoute } from "astro";
import { AUTH_FORWARD_SECRET, COD_SERVER_URL } from "astro:env/server";
import { forwardSignIn } from "./forward";

/** The dashboard's one server route: sign-in and the MCP relay, forwarded to cod-server. */
export const signInRoute: APIRoute = (context) =>
  forwardSignIn(context.request, clientAddressOf(context), { serverUrl: COD_SERVER_URL, forwardSecret: AUTH_FORWARD_SECRET });

function clientAddressOf(context: APIContext): string | undefined {
  try {
    return context.clientAddress;
  } catch {
    return undefined;
  }
}
