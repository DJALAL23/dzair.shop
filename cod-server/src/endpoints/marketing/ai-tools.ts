import { tool } from "ai";
import { z } from "zod";
import type { AppDb } from "@/db";
import { toolOutput } from "@/lib/tool-output-schema";
import { buildAdsReport, loadReportFacts } from "../../../../cod-shared/marketing/report";
import { storeDayOf } from "../../../../cod-shared/time/store-day";
import { addDays } from "../../../../cod-shared/marketing/account-day";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Layer-2 validation, shared with the MCP layer's advertised input schema. */
export const getAdsReportToolSchema = z.object({
  from: day.optional().describe("First store day (YYYY-MM-DD, Algeria). Default: 29 days before `to`"),
  to: day.optional().describe("Last store day (YYYY-MM-DD, Algeria). Default: today"),
  level: z
    .enum(["campaign", "adset", "ad", "placement", "creative"])
    .default("campaign")
    .describe("Which rows to return: Meta's campaigns, ad sets or ads; by placement (Facebook Feed, Instagram Reels…); or by video or image (Meta's split, Meta's count only)"),
  limit: z.number().int().min(1).max(100).default(20).describe("Rows, by spend"),
});

export const MARKETING_TOOL_SCHEMAS: Record<string, z.ZodRawShape> = {
  getAdsReport: getAdsReportToolSchema.shape,
};

const row = z.looseObject({
  level: z.enum(["campaign", "adset", "ad", "placement", "creative"]),
  id: z.string(),
  name: z.string(),
  spendDzd: z.number().nullable().describe("Spend in dinars; null when part of it has no exchange rate"),
  orders: z.number().int().describe("Orders placed in the period that the ad's click brought"),
  confirmed: z.number().int(),
  delivered: z.number().int(),
  returned: z.number().int(),
  costPerDelivered: z.number().nullable().describe("Spend ÷ delivered orders, DZD"),
  leftAfterAds: z.number().nullable().describe("Collected − goods − delivery − spend, DZD; null when part of the spend has no rate"),
  metaPurchases: z.number().int().describe("Meta's own count (default window); never added to Wocart's orders"),
  metaLeads: z.number().int(),
});

export const MARKETING_TOOL_OUTPUT_SCHEMAS: Record<string, z.ZodType> = {
  getAdsReport: toolOutput({
    period: z.looseObject({ from: z.string(), to: z.string() }),
    totals: row.omit({ level: true, id: true, name: true }).extend({ maturity: z.number().nullable().describe("Share of the orders whose story has ended") }),
    rows: z.array(row),
    unratedSpend: z.array(z.looseObject({ currency: z.string(), amount: z.number() })).describe("Spend left out of dinars for want of an exchange rate"),
    repeatOrders: z.number().int().describe("Open orders that repeat the same customer's order of the same product within 24 hours: a duplicate, or a second real order"),
  }),
};

/** To the centime, as the Ads page shows it: 14.08 € at 280 DA is 3942.4, not 3942. */
const round = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);

/**
 * Ads reporting for an AI agent: read-only. Answers "which ad lost money
 * last week?" with the same numbers as the dashboard's Ads page.
 */
export const getMarketingTools = (db: AppDb) => ({
  getAdsReport: tool({
    description:
      "Meta ads beside the orders they really brought. For the orders placed in a period (Algeria store days, default the last 30 days), " +
      "each campaign, ad set or ad (level) with its spend in DZD, the orders its click brought and what became of them (confirmed, delivered, returned), " +
      "the cost per delivered order and what is left after ads (collected − goods − delivery − spend). " +
      "metaPurchases / metaLeads are Meta's own counts and are never added to Wocart's orders. Only the ad accounts the merchant follows are counted; spend in DZD is what it really cost the merchant (each account's Real Cost, else their exchange rate). Read-only.",
    inputSchema: z.object({}).passthrough(),
    execute: async (args) => {
      const parsed = getAdsReportToolSchema.safeParse(args ?? {});
      if (!parsed.success) return { success: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
      const to = parsed.data.to ?? storeDayOf(new Date().toISOString());
      const from = parsed.data.from ?? addDays(to, -29);
      if (from > to) return { success: false, error: "`from` must not be after `to`" };
      if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 400) return { success: false, error: "At most 400 days at once" };
      try {
        const report = buildAdsReport({ from, to }, await loadReportFacts(db, { from, to }));
        const level = parsed.data.level;
        const view = (r: { metrics: typeof report.totals.metrics; derived: typeof report.totals.derived }) => ({
          spendDzd: round(r.derived.spend),
          orders: r.metrics.orders,
          confirmed: r.metrics.confirmed,
          delivered: r.metrics.delivered,
          returned: r.metrics.returned,
          costPerDelivered: round(r.derived.costPerDelivered),
          leftAfterAds: round(r.derived.contribution),
          metaPurchases: r.metrics.metaPurchases,
          metaLeads: r.metrics.metaLeads,
        });
        const rows =
          level === "placement"
            ? report.placements.map((p) => ({ level, id: p.placement ?? "unknown", name: p.placement ?? "unknown", ...view(p) }))
            : level === "creative"
              ? report.creatives.media.rows.map((c) => ({ level, id: c.key, name: c.name ?? c.key, kind: c.kind, ads: c.ads, ...view(c), video3sViews: c.metrics.video3sViews }))
              : (level === "campaign" ? report.campaigns : level === "adset" ? report.adsets : report.ads).map((r) => ({ level: r.level, id: r.id, name: r.name, ...view(r) }));
        return {
          success: true,
          period: report.period,
          totals: { ...view(report.totals), maturity: report.totals.derived.maturity },
          rows: rows.slice(0, parsed.data.limit),
          unratedSpend: report.totals.metrics.unratedSpend,
          repeatOrders: report.tracking.repeatOrders,
        };
      } catch (error) {
        return { success: false, error: `Database error: ${(error as Error).message}` };
      }
    },
  }),
});
