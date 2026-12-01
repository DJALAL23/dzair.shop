/**
 * Reading Meta's Graph API for ads reporting.
 *
 * The token travels only in the `Authorization` header, never in a URL, so
 * no log line or stored row can carry it. Paging re-asks the same path with
 * the `after` cursor instead of following Meta's `paging.next` URL, which
 * repeats the token in its query.
 *
 * Every answer's usage headers are read (`GraphUsage`), so a sync can stop
 * before Meta throttles it, and every refusal is sorted into what the caller
 * should do about it (`GraphErrorKind`).
 */

export const META_GRAPH_VERSION = "v27.0";
export const META_GRAPH_ORIGIN = "https://graph.facebook.com";

/** Above this share of any Meta limit, a sync stops and resumes on its next run. */
export const USAGE_STOP_PCT = 75;

const REQUEST_TIMEOUT_MS = 25_000;

export type GraphErrorKind =
  /** The token is expired, revoked or invalid: the merchant must paste a new one. */
  | "token"
  /** The token lacks a permission or access to this object. */
  | "permission"
  /** Meta's rate limits: wait and retry later. */
  | "throttled"
  /** Meta says try again (including its misleading answer for an unreachable account). */
  | "transient"
  /** The request asks for too much at once: split it. */
  | "too_much_data"
  /** The date range starts beyond what Meta keeps (37 months). */
  | "too_old"
  /** The object does not exist or cannot be seen with this token. */
  | "not_found"
  /** A request Meta refuses as written: a bug on our side. */
  | "invalid_request"
  | "unknown";

export class GraphError extends Error {
  readonly kind: GraphErrorKind;
  readonly status: number;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly traceId: string | null;

  constructor(kind: GraphErrorKind, message: string, details: { status: number; code: number | null; subcode: number | null; traceId: string | null }) {
    super(message);
    this.name = "GraphError";
    this.kind = kind;
    this.status = details.status;
    this.code = details.code;
    this.subcode = details.subcode;
    this.traceId = details.traceId;
  }
}

/** The throttle codes Meta documents for the Marketing API and the Graph API. */
const THROTTLE_CODES = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);
const TOKEN_CODES = new Set([102, 190]);

interface GraphErrorBody {
  message?: unknown;
  code?: unknown;
  error_subcode?: unknown;
  is_transient?: unknown;
  fbtrace_id?: unknown;
}

const asInt = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);

/** What a refusal means, from Meta's error body and the HTTP status. */
export function classifyGraphError(status: number, error: GraphErrorBody | undefined): GraphErrorKind {
  const code = asInt(error?.code);
  const subcode = asInt(error?.error_subcode);
  const message = typeof error?.message === "string" ? error.message : "";
  if (code !== null && TOKEN_CODES.has(code)) return "token";
  if (code !== null && THROTTLE_CODES.has(code)) return "throttled";
  if (code === 100 && subcode === 1487534) return "too_much_data";
  if (/reduce the amount of data/i.test(message)) return "too_much_data";
  if (code === 3018) return "too_old";
  if (code === 100 && subcode === 33) return "not_found";
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) return "permission";
  if (error?.is_transient === true || code === 1 || code === 2) return "transient";
  if (status >= 500) return "transient";
  if (code === 100) return "invalid_request";
  return "unknown";
}

export interface GraphUsage {
  /** The highest share, in percent, of any Meta limit this answer reported. */
  maxPct: number;
  /** Seconds Meta says to wait before calling again; 0 when it says nothing. */
  waitSeconds: number;
  /** Meta's access tier for the app, as it names it (`development_access`, `standard_access`). */
  tier: string | null;
}

function parseJsonHeader(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const PCT_KEYS = ["call_count", "total_cputime", "total_time", "app_id_util_pct", "acc_id_util_pct"] as const;

/**
 * The usage Meta reports on an answer. Meta sends several headers, each with
 * its own shape; the strictest number wins:
 * `x-business-use-case-usage` (per ad account, `estimated_time_to_regain_access`
 * in minutes), `x-fb-ads-insights-throttle`, `x-ad-account-usage`
 * (`reset_time_duration` in seconds) and `x-app-usage`.
 */
export function readUsage(headers: Headers): GraphUsage {
  let maxPct = 0;
  let waitSeconds = 0;
  let tier: string | null = null;
  const visit = (entry: unknown, waitUnit: "minutes" | "seconds" | null) => {
    if (!entry || typeof entry !== "object") return;
    const record = entry as Record<string, unknown>;
    for (const key of PCT_KEYS) {
      const value = record[key];
      if (typeof value === "number" && Number.isFinite(value)) maxPct = Math.max(maxPct, value);
    }
    if (typeof record.ads_api_access_tier === "string") tier = record.ads_api_access_tier;
    const regain = record.estimated_time_to_regain_access;
    if (waitUnit === "minutes" && typeof regain === "number" && regain > 0) waitSeconds = Math.max(waitSeconds, regain * 60);
    const reset = record.reset_time_duration;
    if (waitUnit === "seconds" && typeof reset === "number" && reset > 0) waitSeconds = Math.max(waitSeconds, reset);
  };
  const businessUseCase = parseJsonHeader(headers.get("x-business-use-case-usage"));
  if (businessUseCase && typeof businessUseCase === "object") {
    for (const entries of Object.values(businessUseCase as Record<string, unknown>)) {
      if (Array.isArray(entries)) for (const entry of entries) visit(entry, "minutes");
    }
  }
  visit(parseJsonHeader(headers.get("x-fb-ads-insights-throttle")), null);
  visit(parseJsonHeader(headers.get("x-ad-account-usage")), "seconds");
  visit(parseJsonHeader(headers.get("x-app-usage")), null);
  return { maxPct, waitSeconds, tier };
}

export type GraphParams = Record<string, string | number | boolean | readonly unknown[] | Record<string, unknown> | undefined>;

export interface GraphAnswer<T> {
  body: T;
  usage: GraphUsage;
}

export interface GraphPage<T> {
  data: T[];
  usage: GraphUsage;
  /** The cursor of the next page, or null on the last one. */
  after: string | null;
}

export interface GraphClientOptions {
  token: string;
  fetch: typeof fetch;
  /** Meta's origin; a different one only for a local fake (never on a deployed server). */
  origin?: string;
  version?: string;
}

export interface GraphClient {
  get<T>(path: string, params?: GraphParams): Promise<GraphAnswer<T>>;
  /** One page of a list; pass the previous page's `after` to read the next. */
  page<T>(path: string, params?: GraphParams, after?: string | null): Promise<GraphPage<T>>;
  post<T>(path: string, params?: GraphParams): Promise<GraphAnswer<T>>;
}

function encodeParams(params: GraphParams | undefined): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined) continue;
    query.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return query;
}

/** The path, checked: a node id or edge under the version, never a full URL or a way out of it. */
function checkedPath(path: string): string {
  const clean = path.replace(/^\/+/, "");
  if (!/^[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)*$/.test(clean)) throw new Error(`Not a Graph path: ${path}`);
  return clean;
}

export function graphClient(options: GraphClientOptions): GraphClient {
  const origin = (options.origin ?? META_GRAPH_ORIGIN).replace(/\/+$/, "");
  const version = options.version ?? META_GRAPH_VERSION;
  // Called on its own, never as `options.fetch(…)`: the Workers runtime refuses a fetch called on another object ("Illegal invocation").
  const send = options.fetch;

  async function call<T>(method: "GET" | "POST", path: string, params: GraphParams | undefined): Promise<GraphAnswer<T>> {
    const query = encodeParams(params);
    const url = `${origin}/${version}/${checkedPath(path)}${method === "GET" && [...query].length ? `?${query}` : ""}`;
    let response: Response;
    try {
      response = await send(url, {
        method,
        headers: {
          Authorization: `Bearer ${options.token}`,
          ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: method === "POST" ? query.toString() : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new GraphError("transient", `Meta could not be reached: ${(error as Error)?.name ?? "network error"}`, { status: 0, code: null, subcode: null, traceId: null });
    }
    const usage = readUsage(response.headers);
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new GraphError(response.status >= 500 ? "transient" : "unknown", `Meta answered ${response.status} without JSON`, { status: response.status, code: null, subcode: null, traceId: null });
    }
    const error = (body as { error?: GraphErrorBody } | null)?.error;
    if (!response.ok || error) {
      const kind = classifyGraphError(response.status, error);
      const message = typeof error?.message === "string" ? error.message.split(options.token).join("<token>") : `Meta answered ${response.status}`;
      throw new GraphError(kind, message, {
        status: response.status,
        code: asInt(error?.code),
        subcode: asInt(error?.error_subcode),
        traceId: typeof error?.fbtrace_id === "string" ? error.fbtrace_id : null,
      });
    }
    return { body: body as T, usage };
  }

  return {
    get: (path, params) => call("GET", path, params),
    post: (path, params) => call("POST", path, params),
    async page<T>(path: string, params?: GraphParams, after?: string | null): Promise<GraphPage<T>> {
      const { body, usage } = await call<{ data?: T[]; paging?: { next?: string; cursors?: { after?: string } } }>("GET", path, {
        ...params,
        ...(after ? { after } : {}),
      });
      const next = body.paging?.next ? body.paging.cursors?.after ?? null : null;
      return { data: Array.isArray(body.data) ? body.data : [], usage, after: next };
    },
  };
}
