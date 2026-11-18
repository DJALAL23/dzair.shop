/**
 * Real Meta answers, recorded on 2026-11-15 from two ad accounts (one in
 * DZD running lead campaigns, one in USD running sales campaigns with video
 * ads) and anonymised: every id remapped consistently, every name replaced,
 * links and signed picture URLs rewritten. Numbers and shapes are Meta's.
 * For tests only.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export interface RecordedPage {
  status: number;
  headers: Record<string, string>;
  body: any;
}

export interface Recording {
  recorded: string;
  graphVersion: string;
  pages: RecordedPage[];
}

export function recording(name: string): Recording {
  return JSON.parse(readFileSync(join(HERE, "__fixtures__", `${name}.json`), "utf8")) as Recording;
}

/** Whether a recording exists: an account recorded before a split was read has none for it. */
export function hasRecording(name: string): boolean {
  return existsSync(join(HERE, "__fixtures__", `${name}.json`));
}

/** Every row of every page of a recorded list. */
export function rowsOf(name: string): Record<string, unknown>[] {
  return recording(name).pages.flatMap((page) => (Array.isArray(page.body?.data) ? page.body.data : []));
}

/**
 * Meta's own account totals over the account's whole life, asked at account
 * level the same day as the recordings: the oracle the day rows must add up to.
 */
export const LIFETIME = {
  usdSales: {
    spend: "66.32",
    impressions: 50334,
    clicks: 2336,
    linkClicks: 1686,
    outboundClicks: 1685,
    purchases: 12,
    purchaseValue: "330.95",
    checkouts: 55,
    contentViews: 671,
    messagingStarted: 7,
    landingPageViews: 1089,
    videoThreeSecondViews: 7554,
    videoPlays: 19092,
    videoThruPlays: 1709,
    videoP25: 4442,
    videoP100: 692,
  },
  dzdLeads: {
    spend: "15381.93",
    impressions: 441447,
    clicks: 23487,
    linkClicks: 739,
    outboundClicks: 360,
    leads: 36,
    messagingStarted: 65,
    landingPageViews: 295,
    videoThreeSecondViews: 110636,
    videoPlays: 346222,
    videoThruPlays: 26130,
    videoP25: 92547,
    videoP100: 22496,
  },
} as const;
