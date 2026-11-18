/**
 * Where Meta showed an ad, in the places a merchant knows: Facebook Feed,
 * Facebook Reels, Instagram Stories… Meta names a placement two ways: in its
 * reports (`publisher_platform` and `platform_position`: `facebook` /
 * `facebook_reels`) and in the ad's link, from the `{{placement}}` URL
 * parameter (`Facebook_Mobile_Reels`). Both come to the same Placement, so
 * Meta's spend in a place sits beside the orders that came from it.
 */

export const PLACEMENTS = [
  "facebook_feed",
  "facebook_reels",
  "facebook_stories",
  "facebook_elsewhere",
  "instagram_feed",
  "instagram_reels",
  "instagram_stories",
  "instagram_elsewhere",
  "messenger",
  "audience_network",
  "threads",
  "whatsapp",
  "other",
] as const;
export type Placement = (typeof PLACEMENTS)[number];

type App = "facebook" | "instagram" | "messenger" | "audience_network" | "threads" | "whatsapp";

const APPS: Record<string, App> = {
  facebook: "facebook",
  fb: "facebook",
  instagram: "instagram",
  ig: "instagram",
  messenger: "messenger",
  msg: "messenger",
  audience: "audience_network",
  audience_network: "audience_network",
  an: "audience_network",
  threads: "threads",
  th: "threads",
  whatsapp: "whatsapp",
  wa: "whatsapp",
};

/** A place in an app with feeds, reels and stories; the other apps are one place each. */
function placeIn(app: App, position: string): Placement {
  if (app !== "facebook" && app !== "instagram") return app;
  if (position.includes("reels")) return `${app}_reels`;
  if (position.includes("stories") || position.includes("story")) return `${app}_stories`;
  if (/(^|_)(feed|stream)($|_)/.test(position)) return `${app}_feed`;
  return `${app}_elsewhere`;
}

/** Meta's report names, `facebook` / `facebook_reels`. */
export function placementOfBreakdown(publisherPlatform: string, platformPosition: string): Placement {
  const app = APPS[publisherPlatform.trim().toLowerCase()];
  return app ? placeIn(app, platformPosition.trim().toLowerCase()) : "other";
}

/**
 * The `{{placement}}` an ad link carried (`Facebook_Mobile_Feed`,
 * `Instagram_Stories`…), the app from `{{site_source_name}}` when the
 * placement does not name it. Null when the click said nothing of where it
 * was shown: the order's place is not known.
 */
export function placementOfClick(placement: string | null | undefined, siteSource?: string | null): Placement | null {
  const words = (placement ?? "").trim().toLowerCase().split(/[\s_]+/).filter(Boolean);
  if (words.length === 0) return null;
  const named = APPS[words[0]!];
  const app = named ?? APPS[(siteSource ?? "").trim().toLowerCase()];
  if (!app) return "other";
  return placeIn(app, words.join("_"));
}
