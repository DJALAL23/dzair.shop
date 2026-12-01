/**
 * The URL parameters a merchant puts on their Meta ads so each order is tied
 * to the ad that brought it. Meta fills the `{{…}}` macros when someone
 * clicks; the storefront captures them (attribution/resolve.ts reads the ad
 * from `utm_content`, the ad set from `utm_term`, the campaign from
 * `utm_campaign`, digits only).
 *
 * Ids go in the standard `utm_*` keys, which every analytics tool reads and
 * which never change when an ad is renamed; names ride `wc_*` only to show a
 * readable label before the first sync.
 */

export const META_URL_TEMPLATE =
  "utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}&wc_cn={{campaign.name}}&wc_an={{ad.name}}&wc_pl={{placement}}&wc_ss={{site_source_name}}";

/** Reads `a=b&c=d` without decoding the macros' braces away. */
function parameters(query: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const part of query.replace(/^[?#]/, "").split("&")) {
    const at = part.indexOf("=");
    if (at <= 0) continue;
    let key = part.slice(0, at).trim();
    let value = part.slice(at + 1).trim();
    try {
      key = decodeURIComponent(key);
      value = decodeURIComponent(value);
    } catch {
      // Left as written.
    }
    if (!found.has(key)) found.set(key, value);
  }
  return found;
}

function linkQuery(link: string | null): string {
  if (!link) return "";
  const at = link.indexOf("?");
  return at < 0 ? "" : link.slice(at + 1).split("#")[0];
}

/**
 * Whether an ad tells Wocart which ad it is: its URL parameters, or failing
 * them its link, carry `utm_content={{ad.id}}`. Without it, the orders it
 * brings cannot be tied to it.
 */
export function carriesAdId(urlTags: string | null, link: string | null): boolean {
  for (const query of [urlTags ?? "", linkQuery(link)]) {
    const value = parameters(query).get("utm_content")?.replace(/\s+/g, "");
    if (value === "{{ad.id}}") return true;
  }
  return false;
}
