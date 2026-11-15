import { z } from "@hono/zod-openapi";
import { CONNECTION_STATUSES, SYNC_CAUSES, SYNC_OUTCOMES } from "../../../../cod-shared/marketing/model";

export const AdsConnectionSchema = z
  .object({
    id: z.string(),
    platform: z.literal("meta"),
    label: z.string().openapi({ description: "The merchant's name for it, e.g. the Business Manager it comes from" }),
    subjectId: z.string().nullable().openapi({ description: "The Meta user or system user the token speaks for" }),
    subjectName: z.string().nullable(),
    tokenType: z.string().nullable().openapi({ description: "Meta's type: `SYSTEM_USER` (never expires), `USER`… Null when Meta would not say" }),
    scopes: z.array(z.string()).openapi({ description: "The permissions Meta says the token has" }),
    expiresAt: z.string().nullable().openapi({ description: "When the token stops working; null when it never does, or Meta would not say (see `tokenType`)" }),
    dataAccessExpiresAt: z.string().nullable(),
    status: z.enum(CONNECTION_STATUSES).openapi({ description: "`broken` once Meta refused the token: paste a new one" }),
    errorKind: z.string().nullable(),
    errorMessage: z.string().nullable().openapi({ description: "Meta's own words for the last refusal" }),
    checkedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi("AdsConnection");

export const AdsSyncRunSchema = z
  .object({
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
    cause: z.enum(SYNC_CAUSES),
    outcome: z.enum(SYNC_OUTCOMES).nullable().openapi({ description: "`partial`: stopped to stay within limits, goes on at the next run" }),
    steps: z.array(z.string()),
    calls: z.number().int(),
    rowsWritten: z.number().int(),
    errorKind: z.string().nullable(),
    errorMessage: z.string().nullable(),
  })
  .openapi("AdsSyncRun");

export const AdAccountSchema = z
  .object({
    accountId: z.string().openapi({ description: "Meta's ad account id, without `act_`" }),
    connectionId: z.string().nullable().openapi({ description: "Null once its connection was removed: its history stays" }),
    name: z.string(),
    currency: z.string().openapi({ description: "The currency Meta bills it in: every amount of it is in this currency" }),
    timezoneName: z.string().openapi({ description: "Its days are this time zone's, as Meta reports them" }),
    timezoneOffsetHours: z.number().nullable(),
    accountStatus: z.number().int().nullable().openapi({ description: "Meta's code: 1 active, 2 disabled, 3 unsettled…" }),
    followed: z.boolean(),
    followedAt: z.string().nullable(),
    backfillFrom: z.string().nullable().openapi({ description: "The first day (account day) asked for" }),
    backfilledFrom: z.string().nullable().openapi({ description: "The earliest day read so far" }),
    entitiesSyncedAt: z.string().nullable(),
    recentSyncedAt: z.string().nullable().openapi({ description: "When yesterday and today were last read" }),
    retryAfter: z.string().nullable().openapi({ description: "Meta asked to wait: no call before this time" }),
    errorKind: z.string().nullable(),
    errorMessage: z.string().nullable(),
    errorAt: z.string().nullable(),
    lastRun: AdsSyncRunSchema.nullable(),
  })
  .openapi("AdAccount");
