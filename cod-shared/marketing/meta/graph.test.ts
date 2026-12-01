import { describe, expect, it } from "vitest";
import { classifyGraphError, GraphError, graphClient, readUsage, USAGE_STOP_PCT, META_GRAPH_VERSION } from "./graph";
import { recording, type RecordedPage } from "./fixtures";

const TOKEN = "EAAtest-token-value";

/** A fetch that answers recorded pages in order and keeps what it was asked. */
function replay(pages: RecordedPage[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  let at = 0;
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    const page = pages[Math.min(at++, pages.length - 1)];
    return new Response(JSON.stringify(page.body), { status: page.status, headers: page.headers });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const graphError = (status: number, error: Record<string, unknown>) => classifyGraphError(status, error);

describe("classifyGraphError: what each refusal means", () => {
  it("sorts the refusals Meta really sent", () => {
    const answer = (name: string) => {
      const page = recording(name).pages[0];
      return classifyGraphError(page.status, page.body.error);
    };
    expect(answer("error-bad-field")).toBe("invalid_request");
    expect(answer("error-too-old")).toBe("too_old");
    // Meta's answer for an ad account the token cannot see: code 2, "temporarily unavailable".
    expect(answer("error-unreachable-account")).toBe("transient");
    // A token past its expiry: HTTP 401, code 190, subcode 463.
    expect(answer("error-token-expired")).toBe("token");
  });

  it("sorts the documented codes", () => {
    expect(graphError(400, { code: 190, error_subcode: 463 })).toBe("token");
    expect(graphError(400, { code: 102 })).toBe("token");
    expect(graphError(400, { code: 17, error_subcode: 2446079 })).toBe("throttled");
    expect(graphError(400, { code: 613, error_subcode: 1487742 })).toBe("throttled");
    expect(graphError(400, { code: 4, error_subcode: 1504022 })).toBe("throttled");
    expect(graphError(400, { code: 32 })).toBe("throttled");
    expect(graphError(400, { code: 80000 })).toBe("throttled");
    expect(graphError(400, { code: 80004 })).toBe("throttled");
    expect(graphError(400, { code: 100, error_subcode: 1487534 })).toBe("too_much_data");
    expect(graphError(500, { code: 1, message: "Please reduce the amount of data you're asking for, then retry your request" })).toBe("too_much_data");
    expect(graphError(400, { code: 100, error_subcode: 33 })).toBe("not_found");
    expect(graphError(403, { code: 200 })).toBe("permission");
    expect(graphError(400, { code: 10 })).toBe("permission");
    expect(graphError(400, { code: 299 })).toBe("permission");
    expect(graphError(400, { code: 300 })).toBe("unknown");
    expect(graphError(400, { code: 999, is_transient: true })).toBe("transient");
    expect(graphError(503, {})).toBe("transient");
    expect(graphError(400, { code: 100 })).toBe("invalid_request");
    expect(graphError(400, undefined as never)).toBe("unknown");
  });
});

describe("readUsage", () => {
  it("takes the strictest share of every header Meta sends", () => {
    const headers = new Headers({
      "x-business-use-case-usage": JSON.stringify({ "1": [{ type: "ads_insights", call_count: 12, total_cputime: 3, total_time: 40, estimated_time_to_regain_access: 0, ads_api_access_tier: "development_access" }] }),
      "x-fb-ads-insights-throttle": JSON.stringify({ app_id_util_pct: 55.5, acc_id_util_pct: 7 }),
      "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 9, reset_time_duration: 0 }),
      "x-app-usage": JSON.stringify({ call_count: 2, total_cputime: 1, total_time: 61 }),
    });
    expect(readUsage(headers)).toEqual({ maxPct: 61, waitSeconds: 0, tier: "development_access" });
  });

  it("turns Meta's wait into seconds: minutes from the business header, seconds from the account header", () => {
    expect(readUsage(new Headers({ "x-business-use-case-usage": JSON.stringify({ "1": [{ call_count: 100, estimated_time_to_regain_access: 5 }] }) })).waitSeconds).toBe(300);
    expect(readUsage(new Headers({ "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 100, reset_time_duration: 120 }) })).waitSeconds).toBe(120);
  });

  it("reads the headers of a real answer, and nothing from a broken one", () => {
    const usage = readUsage(new Headers(recording("usd-sales-ad-days").pages[0].headers));
    expect(usage.tier).toBe("development_access");
    expect(usage.maxPct).toBeLessThan(USAGE_STOP_PCT);
    expect(readUsage(new Headers({ "x-app-usage": "not json" }))).toEqual({ maxPct: 0, waitSeconds: 0, tier: null });
  });
});

describe("graphClient", () => {
  it("sends the token in the header only, never in the URL", async () => {
    const { fetch, calls } = replay(recording("usd-sales-campaigns").pages);
    const client = graphClient({ token: TOKEN, fetch });
    await client.page("act_1/campaigns", { fields: ["id", "name"].join(","), filtering: [{ field: "effective_status", operator: "IN", value: ["ACTIVE"] }] });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).not.toContain(TOKEN);
    expect(calls[0].url.startsWith(`https://graph.facebook.com/${META_GRAPH_VERSION}/act_1/campaigns?`)).toBe(true);
    expect(new URL(calls[0].url).searchParams.get("filtering")).toBe('[{"field":"effective_status","operator":"IN","value":["ACTIVE"]}]');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("pages by cursor while Meta says there is a next page, and stops on the last", async () => {
    const pages: RecordedPage[] = [
      { status: 200, headers: {}, body: { data: [{ id: "1" }], paging: { cursors: { before: "a", after: "c1" }, next: "https://graph.facebook.com/v27.0/act_1/ads?access_token=SECRET&after=c1" } } },
      { status: 200, headers: {}, body: { data: [{ id: "2" }], paging: { cursors: { before: "c1", after: "c2" } } } },
    ];
    const { fetch, calls } = replay(pages);
    const client = graphClient({ token: TOKEN, fetch });
    const first = await client.page<{ id: string }>("act_1/ads", { limit: 1 });
    expect(first).toMatchObject({ data: [{ id: "1" }], after: "c1" });
    const second = await client.page<{ id: string }>("act_1/ads", { limit: 1 }, first.after);
    expect(second).toMatchObject({ data: [{ id: "2" }], after: null });
    expect(new URL(calls[1].url).searchParams.get("after")).toBe("c1");
    expect(calls[1].url).not.toContain("SECRET");
  });

  it("reads a real three-page list to its end", async () => {
    const real = recording("dzd-leads-regions").pages;
    expect(real.length).toBe(3);
    const { fetch } = replay(real);
    const client = graphClient({ token: TOKEN, fetch });
    let after: string | null = null;
    let rows = 0;
    let pages = 0;
    do {
      const page: { data: unknown[]; after: string | null } = await client.page("act_1/insights", {}, after);
      rows += page.data.length;
      after = page.after;
      pages += 1;
    } while (after && pages < 10);
    expect(pages).toBe(3);
    expect(rows).toBe(real.reduce((n, p) => n + p.body.data.length, 0));
  });

  it("throws a sorted GraphError carrying Meta's code, never the token", async () => {
    const { fetch } = replay([{ status: 400, headers: {}, body: { error: { message: `Invalid OAuth access token ${TOKEN}`, type: "OAuthException", code: 190, error_subcode: 460, fbtrace_id: "T1" } } }]);
    const error = await graphClient({ token: TOKEN, fetch }).get("me").catch((e) => e);
    expect(error).toBeInstanceOf(GraphError);
    expect(error).toMatchObject({ kind: "token", status: 400, code: 190, subcode: 460, traceId: "T1" });
    expect(error.message).not.toContain(TOKEN);
  });

  it("treats a network failure and a non-JSON 5xx as passing troubles", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(graphClient({ token: TOKEN, fetch: down }).get("me")).rejects.toMatchObject({ kind: "transient", status: 0 });
    const html = (async () => new Response("<html>bad gateway</html>", { status: 502 })) as unknown as typeof fetch;
    await expect(graphClient({ token: TOKEN, fetch: html }).get("me")).rejects.toMatchObject({ kind: "transient", status: 502 });
  });

  it("refuses a path that is a URL or leaves the version", async () => {
    const { fetch, calls } = replay([{ status: 200, headers: {}, body: {} }]);
    const client = graphClient({ token: TOKEN, fetch });
    for (const bad of ["https://evil.example/x", "../v1.0/me", "me?access_token=x", "act_1/../../me", ""]) {
      await expect(client.get(bad)).rejects.toThrow(/Not a Graph path/);
    }
    expect(calls).toHaveLength(0);
  });

  it("posts its parameters in the body, for an async report", async () => {
    const { fetch, calls } = replay(recording("async-start").pages);
    const answer = await graphClient({ token: TOKEN, fetch }).post<{ report_run_id: string }>("act_1/insights", { level: "ad", time_increment: 1 });
    expect(answer.body.report_run_id).toMatch(/^\d+$/);
    expect(calls[0].url).toBe(`https://graph.facebook.com/${META_GRAPH_VERSION}/act_1/insights`);
    expect(calls[0].init.method).toBe("POST");
    expect(String(calls[0].init.body)).toBe("level=ad&time_increment=1");
  });

  it("calls fetch on its own, as the Workers runtime requires", async () => {
    // Workers throw "Illegal invocation" when fetch is called on another object (options.fetch(...)).
    const strict = function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(new Response(JSON.stringify({ id: "1" }), { status: 200 }));
    } as unknown as typeof fetch;
    await expect(graphClient({ token: TOKEN, fetch: strict }).get("me")).resolves.toMatchObject({ body: { id: "1" } });
  });

  it("uses another origin only when told to (a local fake)", async () => {
    const { fetch, calls } = replay([{ status: 200, headers: {}, body: { id: "1" } }]);
    await graphClient({ token: TOKEN, fetch, origin: "http://127.0.0.1:8799/" }).get("me");
    expect(calls[0].url).toBe(`http://127.0.0.1:8799/${META_GRAPH_VERSION}/me`);
  });
});
