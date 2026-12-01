/**
 * Ads reporting (cod-shared/marketing): Meta tokens the merchant pastes and
 * the ad accounts they follow. Seeing them takes meta:read; connecting,
 * following and syncing take meta:manage. Tokens are never returned.
 */

import { OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppContext } from "@/types";
import { defineRoute } from "@/lib/route-builder";
import { SCOPES } from "../../../../cod-shared/rbac/scopes";
import { MessageResponseSchema, SuccessResponseSchema } from "@/openapi/schemas";
import { AdAccountRealCostSchema, AdAccountSchema, AdsConnectionSchema, AdsReportSchema } from "@/openapi/schemas/marketing";
import * as h from "./handlers";
import * as v from "./validation";

const json = <T extends z.ZodType>(schema: T) => ({ "application/json": { schema } });
const TAGS = ["Ads reporting"];
const connectionWithAccounts = SuccessResponseSchema(z.object({ connection: AdsConnectionSchema, accounts: z.array(AdAccountSchema) }));

const routes = [
  defineRoute({
    method: "get",
    path: "/meta/connections",
    auth: { scope: SCOPES.META_READ },
    tags: TAGS,
    summary: "List the Meta ads connections",
    description: "Every Meta token pasted for ads reporting, with what Meta said it is. The token itself is never returned.",
    operationId: "listAdsConnections",
    responses: { 200: { description: "The connections", content: json(SuccessResponseSchema(z.array(AdsConnectionSchema))) } },
    handler: h.listConnections,
  }),
  defineRoute({
    method: "post",
    path: "/meta/connections",
    auth: { scope: SCOPES.META_MANAGE },
    tags: TAGS,
    summary: "Connect a Meta token",
    description:
      "Checks the token with Meta (who it is for, its permissions, its expiry when Meta says) and keeps it with every ad account it opens, unfollowed. A token Meta refuses is `ADS_TOKEN_REFUSED`; one that cannot read ads is `ADS_TOKEN_CANNOT_READ`; Meta not answering is 503 `ADS_PLATFORM_UNAVAILABLE`.",
    operationId: "createAdsConnection",
    body: v.connectionCreateSchema,
    responses: { 201: { description: "The connection and every known ad account", content: json(connectionWithAccounts) } },
    handler: h.createConnection,
  }),
  defineRoute({
    method: "patch",
    path: "/meta/connections/{id}",
    auth: { scope: SCOPES.META_MANAGE },
    tags: TAGS,
    summary: "Rename a Meta connection, or give it a new token",
    description: "A new token is checked with Meta first; the connection works again with it.",
    operationId: "updateAdsConnection",
    params: v.connectionParams,
    body: v.connectionUpdateSchema,
    responses: { 200: { description: "The connection", content: json(SuccessResponseSchema(AdsConnectionSchema)) } },
    handler: h.updateConnection,
  }),
  defineRoute({
    method: "post",
    path: "/meta/connections/{id}/check",
    auth: { scope: SCOPES.META_MANAGE },
    tags: TAGS,
    summary: "Check a Meta connection again",
    description: "Asks Meta again what the stored token is and which ad accounts it opens. A token Meta now refuses marks the connection `broken`.",
    operationId: "checkAdsConnection",
    params: v.connectionParams,
    responses: { 200: { description: "The connection and every known ad account", content: json(connectionWithAccounts) } },
    handler: h.checkConnection,
  }),
  defineRoute({
    method: "delete",
    path: "/meta/connections/{id}",
    auth: { scope: SCOPES.META_MANAGE },
    tags: TAGS,
    summary: "Remove a Meta connection",
    description: "Forgets the token. Its ad accounts stop being followed; every day already read is kept.",
    operationId: "deleteAdsConnection",
    params: v.connectionParams,
    responses: { 200: { description: "Removed", content: json(MessageResponseSchema) } },
    handler: h.deleteConnection,
  }),
  defineRoute({
    method: "get",
    path: "/meta/accounts",
    auth: { scope: SCOPES.META_READ },
    tags: TAGS,
    summary: "List the Meta ad accounts",
    description: "Every ad account a connection opened, followed first, with how far its sync has got and its last run.",
    operationId: "listAdAccounts",
    responses: { 200: { description: "The ad accounts", content: json(SuccessResponseSchema(z.array(AdAccountSchema))) } },
    handler: h.listAccounts,
  }),
  defineRoute({
    method: "patch",
    path: "/meta/accounts/{accountId}",
    auth: { scope: SCOPES.META_MANAGE },
    tags: TAGS,
    summary: "Follow an ad account, or stop following it",
    description:
      "Following reads its history back `backfillDays` (90 by default, as far as Meta keeps: about 37 months) and starts its first sync at once; the hourly schedule keeps it current. Stopping keeps every day already read, but the report leaves the account out until it is followed again.",
    operationId: "updateAdAccount",
    params: v.accountParams,
    body: v.accountUpdateSchema,
    responses: { 200: { description: "The ad account", content: json(SuccessResponseSchema(AdAccountSchema)) } },
    handler: h.updateAccount,
  }),
  defineRoute({
    method: "get",
    path: "/meta/real-costs",
    auth: { scope: SCOPES.FINANCE_READ },
    tags: TAGS,
    summary: "List what each ad account's spend really costs",
    description: "Every ad account's Real Cost, each account's newest first.",
    operationId: "listAdAccountRealCosts",
    responses: { 200: { description: "The Real Costs", content: json(SuccessResponseSchema(z.array(AdAccountRealCostSchema))) } },
    handler: h.listAccountRates,
  }),
  defineRoute({
    method: "post",
    path: "/meta/accounts/{accountId}/real-costs",
    auth: { scope: SCOPES.FINANCE_MANAGE },
    tags: TAGS,
    summary: "Set what an ad account's spend really costs",
    description:
      "One top-up as the card statement shows it: what Meta charged, in the account's currency, and what that really cost in dinars (the card's amount × what each euro or dollar cost). From `validFrom` on, the report counts this account's spend at it, over the store's exchange rate; earlier days keep theirs. The same account and day again replaces it.",
    operationId: "setAdAccountRealCost",
    params: v.accountParams,
    body: v.accountRateSchema,
    responses: { 200: { description: "The Real Cost", content: json(SuccessResponseSchema(AdAccountRealCostSchema)) }, 404: { description: "No such ad account" } },
    handler: h.setAccountRate,
  }),
  defineRoute({
    method: "delete",
    path: "/meta/accounts/{accountId}/real-costs/{id}",
    auth: { scope: SCOPES.FINANCE_MANAGE },
    tags: TAGS,
    summary: "Remove a Real Cost entered by mistake",
    description: "The days it held take the account's Real Cost before it, or the store's exchange rate.",
    operationId: "removeAdAccountRealCost",
    params: v.accountRateParams,
    responses: { 200: { description: "Removed", content: json(MessageResponseSchema) }, 404: { description: "No such Real Cost" } },
    handler: h.removeAccountRate,
  }),
  defineRoute({
    method: "post",
    path: "/meta/accounts/{accountId}/sync",
    auth: { scope: SCOPES.META_MANAGE },
    tags: TAGS,
    summary: "Sync an ad account now",
    description: "Reads what is due within one request's budget; the hourly schedule finishes the rest. Asked again within two minutes: 429 `ADS_SYNC_TOO_SOON`.",
    operationId: "syncAdAccount",
    params: v.accountParams,
    responses: { 202: { description: "Started", content: json(MessageResponseSchema) } },
    handler: h.syncAccountNow,
  }),
  defineRoute({
    method: "get",
    path: "/report",
    auth: { scope: SCOPES.FINANCE_READ },
    tags: TAGS,
    summary: "The ads report",
    description:
      "Each ad's spend (Meta, on the ad account's days, in dinars at the merchant's own rate) beside the orders placed in the period (Algeria store days) that its click brought, and what became of them: confirmed, delivered, returned, collected, goods, delivery costs and the contribution. \"Meta says\" counts are Meta's own and never added to Wocart's. Spend that cannot be counted in dinars is named in `unratedSpend`, never guessed. Only followed ad accounts are counted; the orders their ads brought from accounts no longer followed are left out and counted in `tracking.ordersFromUnfollowedAccounts`.",
    operationId: "getAdsReport",
    query: v.reportQuerySchema,
    responses: { 200: { description: "The report", content: json(SuccessResponseSchema(AdsReportSchema)) } },
    handler: h.getReport,
  }),
];

const router = new OpenAPIHono<AppContext>();
for (const route of routes) router.openapi(route.route, route.handler);

export default router;
