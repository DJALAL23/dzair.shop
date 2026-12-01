import type { Env } from "@/types/env";
import { isForwardSecret } from "../../../cod-shared/lib/forwarded-request";
import { LOGIN_TICKET_MIN_KEY_BYTES } from "../../../cod-shared/lib/login-ticket";

export const AUTH_SECRET_MIN_LENGTH = 32;

export type SignInEnv = Pick<
  Env,
  | "BETTER_AUTH_SECRET"
  | "AUTH_FORWARD_SECRET"
  | "AUTH_TRUSTED_ORIGINS"
  | "BETTER_AUTH_URL"
  | "WORKER_URL"
  | "WORKER_SELF_URL"
  | "MCP_LOGIN_TICKET_SECRET"
>;

export interface SignInConfig {
  secret: string;
  forwardSecret: string;
  /** The dashboard's origin: Better Auth's base URL, the JWT issuer, the cookies' site. */
  dashboardOrigin: string;
  /** This server's public origin: the JWT audience. */
  apiOrigin: string;
  /** Every origin this server answers on, for the MCP relay's `next` check. */
  selfOrigins: string[];
  trustedOrigins: string[];
  ticketSecret: string | null;
}

/** The sign-in settings, or null while any required one is missing or too weak: sign-in then stays closed. */
export function readSignInConfig(env: SignInEnv): SignInConfig | null {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < AUTH_SECRET_MIN_LENGTH) return null;
  if (!isForwardSecret(env.AUTH_FORWARD_SECRET)) return null;
  const dashboardOrigin = originOf(env.BETTER_AUTH_URL);
  const selfOrigins = [...new Set([originOf(env.WORKER_URL), originOf(env.WORKER_SELF_URL)].filter((o): o is string => o !== null))];
  const apiOrigin = selfOrigins[0];
  if (!dashboardOrigin || !apiOrigin) return null;
  const extra = (env.AUTH_TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((o) => originOf(o.trim()))
    .filter((o): o is string => o !== null);
  const ticket = env.MCP_LOGIN_TICKET_SECRET;
  return {
    secret,
    forwardSecret: env.AUTH_FORWARD_SECRET,
    dashboardOrigin,
    apiOrigin,
    selfOrigins,
    trustedOrigins: [...new Set([dashboardOrigin, ...extra])],
    ticketSecret: ticket && new TextEncoder().encode(ticket).length >= LOGIN_TICKET_MIN_KEY_BYTES ? ticket : null,
  };
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}
