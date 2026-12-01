import { z } from "@hono/zod-openapi";
import { DEFAULT_BACKFILL_DAYS } from "../../../../cod-shared/marketing/model";

/** Meta's access tokens: long, URL-safe, no spaces. */
const token = z
  .string()
  .trim()
  .min(20)
  .max(2_000)
  .regex(/^[A-Za-z0-9._|-]+$/, "Not a Meta access token")
  .openapi({ description: "A Meta access token (a system user's, with `ads_read`, never expires). Stored, never sent back" });

const label = z.string().trim().min(1).max(80);

export const connectionCreateSchema = z.object({ label, token });

export const connectionUpdateSchema = z
  .object({ label: label.optional(), token: token.optional() })
  .refine((body) => body.label !== undefined || body.token !== undefined, { message: "Give a label, a token, or both" });

export const connectionParams = z.object({ id: z.string().min(1).max(64) });

export const accountParams = z.object({ accountId: z.string().regex(/^\d{1,32}$/) });

export const accountUpdateSchema = z.object({
  followed: z.boolean(),
  backfillDays: z
    .number()
    .int()
    .min(0)
    .max(1_100)
    .optional()
    .openapi({ description: `Days back to read when following (default ${DEFAULT_BACKFILL_DAYS}); Meta keeps about 37 months. A deeper value later only reads further back` }),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const accountRateParams = z.object({ accountId: z.string().regex(/^\d{1,32}$/), id: z.string().min(1).max(64) });

/** One top-up as the card statement shows it: what Meta charged, and what that cost in dinars. */
export const accountRateSchema = z.object({
  validFrom: day.openapi({ description: "The ad account's first day this Real Cost holds; earlier days keep theirs", example: "2026-11-16" }),
  charged: z.number().positive().max(1_000_000_000).openapi({ description: "What Meta charged, in the ad account's currency", example: 1000 }),
  paidDzd: z.number().positive().max(100_000_000_000).openapi({ description: "What it really cost, in dinars (the card's amount × what each euro or dollar cost)", example: 1873.2 }),
});

/** The report's period: store days, both included, a little over a year at most. */
export const reportQuerySchema = z
  .object({ from: day, to: day })
  .refine((q) => q.from <= q.to, { message: "`from` must not be after `to`" })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 400, { message: "At most 400 days at once" });
