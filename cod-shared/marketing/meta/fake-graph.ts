/**
 * A fake of Meta's Graph API that answers from the recorded real answers
 * (fixtures.ts), for tests and for local development, never for a store.
 *
 * It answers what the sync and the connect check ask: `me`,
 * `me/permissions`, `debug_token`, `me/adaccounts`, an account's
 * campaigns / ad sets / ads, and its insights per ad per day, per
 * campaign, region and day, per ad set, placement and day, and per ad, day
 * and video, image, headline or primary text, filtered by the asked time
 * range and paged by
 * cursor as Meta does. `shiftDays` moves every recorded day (and nothing
 * else), so old recordings can play as this week's. Faults and usage
 * headers can be injected per call.
 */

import { addDays } from "../account-day";
import { hasRecording, recording, rowsOf, type RecordedPage } from "./fixtures";

/** The last day each recorded account spent on, as recorded. */
export const FAKE_LAST_DAYS = { "9000000000000001": "2026-10-23", "90000000000000002": "2026-06-06" } as const;

export const FAKE_ACCOUNTS = {
  /** USD, sales campaigns with video ads, Africa/Algiers in the recording's time zone list. */
  usdSales: "9000000000000001",
  /** DZD, lead and page-like campaigns. */
  dzdLeads: "90000000000000002",
} as const;

const SETS: Record<string, string> = { [FAKE_ACCOUNTS.usdSales]: "usd-sales", [FAKE_ACCOUNTS.dzdLeads]: "dzd-leads" };

export interface FakeCall {
  method: string;
  path: string;
  params: URLSearchParams;
  authorization: string | null;
}

export interface FakeGraphOptions {
  /** The token the fake accepts; any other is refused with Meta's code 190. */
  token: string;
  /** Days added to every recorded day: one number for every account, or one per account id. */
  shiftDays?: number | Record<string, number>;
  /** Rows per page when the request asks for more (to exercise paging). */
  pageSize?: number;
  /** A fault for a call, by its 0-based number and path; return null to answer normally. */
  fault?: (call: FakeCall, index: number) => RecordedPage | null;
  /** Usage headers to send with every answer. */
  usage?: Record<string, string>;
  /** What `debug_token` says; null answers as for a token whose user is not a developer of the app. */
  debug?: { type: string; expires_at: number; data_access_expires_at: number; scopes?: string[] } | null;
  scopes?: string[];
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const graphError = (status: number, code: number, message: string, subcode?: number) =>
  json(status, { error: { message, type: "OAuthException", code, ...(subcode ? { error_subcode: subcode } : {}), fbtrace_id: "FAKE" } });

function shifted<T extends Record<string, unknown>>(row: T, days: number): T {
  if (!days) return row;
  const copy: Record<string, unknown> = { ...row };
  for (const key of ["date_start", "date_stop"]) if (typeof copy[key] === "string") copy[key] = addDays(copy[key] as string, days);
  return copy as T;
}

function pick(row: Record<string, unknown>, fields: string | null): Record<string, unknown> {
  if (!fields) return row;
  const wanted = new Set(fields.split(",").map((f) => f.replace(/[.{(].*$/, "").trim()));
  wanted.add("id");
  return Object.fromEntries(Object.entries(row).filter(([key]) => wanted.has(key) || key === "region"));
}

/** Each Insights read the fake answers: its breakdown, the level Meta answers it at, and the recording it plays. */
const SPLITS: Record<string, { level: string; recording: string }> = {
  "": { level: "ad", recording: "ad-days" },
  region: { level: "campaign", recording: "regions" },
  "publisher_platform,platform_position": { level: "adset", recording: "placements" },
  media_asset: { level: "ad", recording: "media" },
  title_asset: { level: "ad", recording: "titles" },
  body_asset: { level: "ad", recording: "bodies" },
};

export function fakeGraph(options: FakeGraphOptions) {
  const calls: FakeCall[] = [];
  const shiftOf = (accountId: string) => (typeof options.shiftDays === "number" ? options.shiftDays : options.shiftDays?.[accountId] ?? 0);

  function paged(rows: Record<string, unknown>[], params: URLSearchParams) {
    const limit = Math.min(Number(params.get("limit") ?? 25) || 25, options.pageSize ?? Number.POSITIVE_INFINITY);
    const start = Number(params.get("after") ?? 0) || 0;
    const page = rows.slice(start, start + limit);
    const end = start + page.length;
    return {
      data: page,
      paging: { cursors: { before: String(start), after: String(end) }, ...(end < rows.length ? { next: `https://graph.facebook.com/v27.0/next?access_token=${options.token}&after=${end}` } : {}) },
    };
  }

  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const params = method === "POST" ? new URLSearchParams(String(init?.body ?? "")) : url.searchParams;
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    const headers = new Headers(init?.headers);
    const call: FakeCall = { method, path, params, authorization: headers.get("authorization") };
    calls.push(call);
    const injected = options.fault?.(call, calls.length - 1);
    if (injected) return json(injected.status, injected.body, injected.headers);
    if (call.authorization !== `Bearer ${options.token}`) return graphError(400, 190, "Invalid OAuth access token - Cannot parse access token");
    const usage = options.usage ?? {};

    if (path === "me") return json(200, { id: "9100000000000001", name: "Fake Merchant" }, usage);
    if (path === "me/permissions") return json(200, { data: (options.scopes ?? ["ads_read", "public_profile"]).map((permission) => ({ permission, status: "granted" })) }, usage);
    if (path === "debug_token") {
      if (method !== "POST" || params.get("method") !== "get") return graphError(400, 100, "Unsupported post request.", 33);
      if (options.debug === null) return graphError(400, 100, "(#100) You must provide an app access token, or a user access token that is an owner or developer of the app");
      const debug = options.debug ?? { type: "SYSTEM_USER", expires_at: 0, data_access_expires_at: 0 };
      return json(200, { data: { app_id: "9200000000000001", is_valid: true, ...debug, scopes: debug.scopes ?? options.scopes ?? ["ads_read"] } }, usage);
    }
    if (path === "me/adaccounts") {
      const accounts = rowsOf("adaccounts");
      return json(200, paged(accounts.map((row) => pick(row, params.get("fields"))), params), usage);
    }

    const match = /^act_(\d+)\/(campaigns|adsets|ads|insights)$/.exec(path);
    if (!match) return graphError(400, 100, `Unsupported get request. Object with ID '${path}' does not exist`, 33);
    const [, accountId, edge] = match;
    const set = SETS[accountId];
    if (!set) return json(400, recording("error-unreachable-account").pages[0].body, usage);

    if (edge !== "insights") {
      const rows = rowsOf(`${set}-${edge}`);
      return json(200, paged(rows, params), usage);
    }

    const range = params.get("time_range") ? (JSON.parse(params.get("time_range")!) as { since: string; until: string }) : null;
    const split = SPLITS[params.get("breakdowns") ?? ""];
    if (!split || params.get("level") !== split.level) return graphError(400, 100, "The fake answers ad days, campaign regions, ad set placements and ad assets only");
    const name = `${set}-${split.recording}`;
    const source = (hasRecording(name) ? rowsOf(name) : []).map((row) => shifted(row, shiftOf(accountId)));
    const rows = source.filter((row) => !range || ((row.date_start as string) >= range.since && (row.date_start as string) <= range.until));
    return json(200, paged(rows, params), usage);
  }) as typeof globalThis.fetch;

  return { fetch, calls };
}
