/**
 * What a pasted Meta token is, and what it opens: read once when the
 * merchant pastes it, and again whenever they ask.
 *
 * - `/me`: who the token speaks for (a person, or a system user);
 * - `/me/permissions`: what it may do; reading ads needs `ads_read` (or
 *   `ads_management`, which includes reading);
 * - `debug_token`: its type and expiry. Meta answers it only when the
 *   token's user is a developer of the token's app, the case of a merchant's
 *   own app; otherwise the expiry is unknown, never guessed. It is asked by
 *   POST (`method=get`) so the token rides the body, never a URL;
 * - `/me/adaccounts`: every ad account it can read.
 */

import { GraphError, type GraphClient } from "./graph";
import { toCount } from "./insights";

export const READ_PERMISSIONS = ["ads_read", "ads_management"] as const;

export const AD_ACCOUNT_FIELDS = ["id", "account_id", "name", "currency", "timezone_name", "timezone_offset_hours_utc", "account_status"] as const;

export interface AdAccount {
  accountId: string;
  name: string;
  currency: string;
  timezoneName: string;
  timezoneOffsetHours: number | null;
  status: number | null;
}

export interface TokenCheck {
  subjectId: string;
  subjectName: string | null;
  /** Meta's type (`USER`, `SYSTEM_USER`, `PAGE`), or null when Meta would not say. */
  tokenType: string | null;
  /** The permissions Meta says are granted. */
  scopes: string[];
  canReadAds: boolean;
  /** When the token stops working (ISO); null when it never does or Meta would not say. */
  expiresAt: string | null;
  /** Whether Meta said when it expires (so a null `expiresAt` means "never"). */
  expiryKnown: boolean;
  dataAccessExpiresAt: string | null;
  accounts: AdAccount[];
}

const MAX_ACCOUNT_PAGES = 10;

const isoOf = (unixSeconds: unknown): string | null => (typeof unixSeconds === "number" && unixSeconds > 0 ? new Date(unixSeconds * 1000).toISOString() : null);

/** One row of `/me/adaccounts`, or null when it lacks what identifies it. */
export function adAccountOf(row: Record<string, unknown>): AdAccount | null {
  const raw = typeof row.account_id === "string" ? row.account_id : typeof row.id === "string" ? row.id.replace(/^act_/, "") : "";
  if (!/^\d{1,32}$/.test(raw)) return null;
  const currency = typeof row.currency === "string" && /^[A-Z]{3}$/.test(row.currency) ? row.currency : null;
  const timezoneName = typeof row.timezone_name === "string" && row.timezone_name.length <= 64 ? row.timezone_name : null;
  if (!currency || !timezoneName) return null;
  const offset = row.timezone_offset_hours_utc;
  return {
    accountId: raw,
    name: typeof row.name === "string" && row.name.trim() ? row.name.slice(0, 200) : raw,
    currency,
    timezoneName,
    timezoneOffsetHours: typeof offset === "number" && Number.isFinite(offset) ? offset : null,
    status: toCount(row.account_status),
  };
}

/** Reads what the token is and opens. Throws a GraphError when Meta refuses the token itself. */
export async function checkToken(client: GraphClient, token: string): Promise<TokenCheck> {
  const me = await client.get<{ id?: string; name?: string }>("me", { fields: "id,name" });
  const subjectId = typeof me.body.id === "string" ? me.body.id : "";
  if (!subjectId) throw new GraphError("unknown", "Meta did not say whom the token is for", { status: 200, code: null, subcode: null, traceId: null });

  const permissions = await client.get<{ data?: Array<{ permission?: string; status?: string }> }>("me/permissions");
  const scopes = (permissions.body.data ?? []).filter((p) => p.status === "granted" && typeof p.permission === "string").map((p) => p.permission!);

  let tokenType: string | null = null;
  let expiresAt: string | null = null;
  let expiryKnown = false;
  let dataAccessExpiresAt: string | null = null;
  try {
    const debug = await client.post<{ data?: { type?: string; expires_at?: number; data_access_expires_at?: number; is_valid?: boolean } }>("debug_token", { input_token: token, method: "get" });
    const data = debug.body.data;
    if (data) {
      tokenType = typeof data.type === "string" ? data.type : null;
      expiryKnown = typeof data.expires_at === "number";
      expiresAt = isoOf(data.expires_at);
      dataAccessExpiresAt = isoOf(data.data_access_expires_at);
    }
  } catch (error) {
    // Meta answers debug_token only for a developer of the app; anything but a refused token leaves the expiry unknown.
    if (error instanceof GraphError && error.kind === "token") throw error;
  }

  const accounts: AdAccount[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_ACCOUNT_PAGES; page++) {
    const answer: { data: Record<string, unknown>[]; after: string | null } = await client.page<Record<string, unknown>>("me/adaccounts", { fields: AD_ACCOUNT_FIELDS.join(","), limit: 200 }, after);
    for (const row of answer.data) {
      const account = adAccountOf(row);
      if (account) accounts.push(account);
    }
    after = answer.after;
    if (!after) break;
  }

  return {
    subjectId,
    subjectName: typeof me.body.name === "string" ? me.body.name.slice(0, 200) : null,
    tokenType,
    scopes,
    canReadAds: scopes.some((scope) => (READ_PERMISSIONS as readonly string[]).includes(scope)),
    expiresAt,
    expiryKnown,
    dataAccessExpiresAt,
    accounts,
  };
}
