/**
 * A check of ads reporting against a real Meta ad account, run by hand, never
 * in CI. It reads the account's last days at the ad level with Wocart's own
 * client and parsers, as a sync does, adds them up, and compares the sums with
 * Meta's own account total for the same days: spend, impressions, link clicks,
 * purchases and leads. Nothing is written anywhere.
 *
 *   META_CHECK_TOKEN=… npx tsx scripts/meta-live-check.ts act_123456789 [--days 7]
 *
 * The token is read from the environment and never printed. Exits 1 when a
 * day differs beyond Meta's own rounding (a cent per ad row for spend).
 */

import { checkToken } from "../../cod-shared/marketing/meta/connect";
import { graphClient, type GraphClient } from "../../cod-shared/marketing/meta/graph";
import { adDayOf, AD_DAY_FIELDS, ATTRIBUTION_WINDOWS, META_RESULTS, toCount, toMicros, type AdDay } from "../../cod-shared/marketing/meta/insights";

const token = process.env.META_CHECK_TOKEN?.trim();
const act = process.argv[2];
const daysArg = process.argv.indexOf("--days");
const days = daysArg > 0 ? Number(process.argv[daysArg + 1]) : 7;
if (!token || !act || !/^act_\d+$/.test(act) || !Number.isInteger(days) || days < 1 || days > 90) {
  console.error("Usage: META_CHECK_TOKEN=… npx tsx scripts/meta-live-check.ts act_<id> [--days 1-90]");
  process.exit(2);
}

const client: GraphClient = graphClient({ token: token!, fetch });
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const until = isoDay(new Date(Date.now() - 86_400_000));
const since = isoDay(new Date(Date.now() - days * 86_400_000));

async function all(path: string, params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let after: string | null = null;
  do {
    const page = await client.page<Record<string, unknown>>(path, params as never, after);
    rows.push(...page.data);
    after = page.after;
  } while (after);
  return rows;
}

const actionCount = (actions: unknown, type: string): number => {
  const found = Array.isArray(actions) ? actions.find((a) => (a as { action_type?: unknown }).action_type === type) : undefined;
  return found ? toCount((found as { value?: unknown }).value) ?? 0 : 0;
};

interface Totals {
  spendMicros: number;
  impressions: number;
  linkClicks: number;
  purchases: number;
  leads: number;
  rows: number;
}
const empty = (): Totals => ({ spendMicros: 0, impressions: 0, linkClicks: 0, purchases: 0, leads: 0, rows: 0 });

async function main(): Promise<number> {
  const check = await checkToken(client, token!);
  console.log(`Token: ${check.tokenType ?? "type not said"}, can read ads: ${check.canReadAds}, expires: ${check.expiryKnown ? check.expiresAt ?? "never" : "not said"}, ${check.accounts.length} ad account(s).`);
  const account = check.accounts.find((a) => `act_${a.accountId}` === act);
  if (!account) {
    console.error(`${act} is not among the accounts this token opens.`);
    return 1;
  }
  console.log(`${act}: ${account.currency}, ${account.timezoneName}, ${since} → ${until}.`);

  const adRows = await all(`${act}/insights`, { level: "ad", fields: AD_DAY_FIELDS.join(","), action_attribution_windows: ATTRIBUTION_WINDOWS, time_increment: 1, time_range: { since, until }, limit: 500 });
  const parsed = adRows.map(adDayOf);
  const unread = parsed.filter((d) => d === null).length;
  const byDay = new Map<string, Totals>();
  for (const d of parsed.filter((x): x is AdDay => x !== null)) {
    const t = byDay.get(d.day) ?? empty();
    t.spendMicros += d.spendMicros;
    t.impressions += d.impressions;
    t.linkClicks += d.linkClicks;
    t.purchases += d.results.purchases.value;
    t.leads += d.results.leads.value;
    t.rows += 1;
    byDay.set(d.day, t);
  }

  const accountRows = await all(`${act}/insights`, { level: "account", fields: "date_start,spend,impressions,inline_link_clicks,actions", time_increment: 1, time_range: { since, until }, limit: 500 });
  let failures = unread;
  if (unread > 0) console.log(`✗ ${unread} ad row(s) Wocart could not read.`);
  for (const row of accountRows) {
    const day = String(row.date_start);
    const meta: Totals = {
      spendMicros: toMicros(row.spend) ?? 0,
      impressions: toCount(row.impressions) ?? 0,
      linkClicks: toCount(row.inline_link_clicks) ?? 0,
      purchases: actionCount(row.actions, META_RESULTS.purchases),
      leads: actionCount(row.actions, META_RESULTS.leads),
      rows: 0,
    };
    const ours = byDay.get(day) ?? empty();
    byDay.delete(day);
    const spendOff = Math.abs(ours.spendMicros - meta.spendMicros);
    const same = spendOff <= 10_000 * Math.max(ours.rows, 1) && ours.impressions === meta.impressions && ours.linkClicks === meta.linkClicks && ours.purchases === meta.purchases && ours.leads === meta.leads;
    if (!same) failures += 1;
    console.log(
      `${same ? "✓" : "✗"} ${day}  spend ${(ours.spendMicros / 1e6).toFixed(2)} / ${(meta.spendMicros / 1e6).toFixed(2)}  impressions ${ours.impressions} / ${meta.impressions}  link clicks ${ours.linkClicks} / ${meta.linkClicks}  purchases ${ours.purchases} / ${meta.purchases}  leads ${ours.leads} / ${meta.leads}  (${ours.rows} ad rows)`,
    );
  }
  for (const [day, ours] of byDay) {
    failures += 1;
    console.log(`✗ ${day}  ad rows add up to ${(ours.spendMicros / 1e6).toFixed(2)} but Meta gives no account total for the day`);
  }
  if (accountRows.length === 0 && failures === 0) {
    console.log("Meta has no delivery on these days: nothing was compared. Choose an account with spend, or more days.");
    return 1;
  }
  console.log(failures === 0 ? `Wocart's ad-level days add up to Meta's account totals on all ${accountRows.length} days.` : `${failures} difference(s).`);
  return failures === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
