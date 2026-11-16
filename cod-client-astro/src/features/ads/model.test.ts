import { describe, expect, it } from "vitest";
import { accountStatusKey, adsError, EXPIRY_WARNING_DAYS, expiryState, rateNeed, refusalKey, syncState } from "./model";
import type { AdAccount } from "./types";

const NOW = Date.parse("2026-11-15T12:00:00.000Z");
const DAY = 86_400_000;

const account = (over: Partial<AdAccount> = {}): AdAccount => ({
  accountId: "1",
  connectionId: "k1",
  name: "Shop",
  currency: "DZD",
  timezoneName: "Africa/Algiers",
  timezoneOffsetHours: 1,
  accountStatus: 1,
  followed: true,
  followedAt: "2026-11-01T00:00:00.000Z",
  backfillFrom: "2026-08-17",
  backfilledFrom: "2026-08-17",
  entitiesSyncedAt: "2026-11-15T11:00:00.000Z",
  recentSyncedAt: "2026-11-15T11:00:00.000Z",
  retryAfter: null,
  errorKind: null,
  errorMessage: null,
  errorAt: null,
  lastRun: null,
  ...over,
});

describe("expiryState", () => {
  it("says a system user's token never expires, and admits when Meta would not say", () => {
    expect(expiryState({ expiresAt: null, tokenType: "SYSTEM_USER" }, NOW)).toBe("never");
    expect(expiryState({ expiresAt: null, tokenType: null }, NOW)).toBe("unknown");
  });

  it("warns in the last two weeks, and says when it is over", () => {
    const at = (ms: number) => ({ expiresAt: new Date(ms).toISOString(), tokenType: "USER" });
    expect(expiryState(at(NOW + EXPIRY_WARNING_DAYS * DAY + 1), NOW)).toBe("later");
    expect(expiryState(at(NOW + EXPIRY_WARNING_DAYS * DAY), NOW)).toBe("soon");
    expect(expiryState(at(NOW + 1), NOW)).toBe("soon");
    expect(expiryState(at(NOW), NOW)).toBe("expired");
  });
});

describe("syncState", () => {
  it("names each state an account can be in", () => {
    expect(syncState(account({ followed: false }), NOW)).toBe("not_followed");
    expect(syncState(account({ followed: false, connectionId: null }), NOW)).toBe("no_token");
    expect(syncState(account({ recentSyncedAt: null }), NOW)).toBe("first_sync");
    expect(syncState(account({ backfilledFrom: "2026-10-18" }), NOW)).toBe("reading_history");
    expect(syncState(account({ backfilledFrom: null }), NOW)).toBe("reading_history");
    expect(syncState(account(), NOW)).toBe("up_to_date");
    expect(syncState(account({ backfillFrom: null, backfilledFrom: null }), NOW)).toBe("up_to_date");
  });

  it("tells waiting on Meta's limits apart from a refusal", () => {
    const later = new Date(NOW + 10 * 60_000).toISOString();
    expect(syncState(account({ retryAfter: later, errorKind: "throttled" }), NOW)).toBe("waiting");
    expect(syncState(account({ retryAfter: later, errorKind: null }), NOW)).toBe("waiting");
    expect(syncState(account({ retryAfter: later, errorKind: "permission" }), NOW)).toBe("refused");
    expect(syncState(account({ errorKind: "invalid_request" }), NOW)).toBe("refused");
    // Past the wait, a passing trouble is retried on the next run: never shown as stopped.
    expect(syncState(account({ retryAfter: new Date(NOW - 1).toISOString(), errorKind: "transient" }), NOW)).toBe("retrying");
    expect(syncState(account({ errorKind: "throttled" }), NOW)).toBe("retrying");
  });
});

describe("rateNeed", () => {
  it("counts dinars as they are, dollars and euros at the merchant's rate, and nothing else", () => {
    expect(rateNeed("DZD", [])).toBe("none");
    expect(rateNeed("USD", ["USD"])).toBe("none");
    expect(rateNeed("USD", ["EUR"])).toBe("set_rate");
    expect(rateNeed("EUR", [])).toBe("set_rate");
    expect(rateNeed("INR", ["USD", "EUR"])).toBe("not_supported");
    // A member who may not read the rates is not told to set one.
    expect(rateNeed("USD", null)).toBe("none");
  });
});

describe("words", () => {
  it("name Meta's account statuses, and an unknown one", () => {
    expect(accountStatusKey(1)).toBe("account_status.active");
    expect(accountStatusKey(3)).toBe("account_status.unsettled");
    expect(accountStatusKey(42)).toBe("account_status.unknown");
    expect(accountStatusKey(null)).toBe("account_status.unknown");
  });

  it("turn the API's codes and Meta's refusals into the merchant's words", () => {
    const t = (key: string) => key;
    expect(adsError({ code: "ADS_TOKEN_REFUSED" }, t)).toBe("errors.token_refused");
    expect(adsError({ code: "ADS_SYNC_TOO_SOON" }, t)).toBe("errors.too_soon");
    expect(adsError({ code: "VALIDATION_FAILED" }, t)).toBe("errors.not_a_token");
    expect(adsError(new Error("x"), t)).toBe("errors.generic");
    expect(refusalKey("token")).toBe("refusal.token");
    expect(refusalKey("not_found")).toBe("refusal.permission");
    expect(refusalKey("throttled")).toBe("refusal.throttled");
    expect(refusalKey(null)).toBe("refusal.other");
  });
});
