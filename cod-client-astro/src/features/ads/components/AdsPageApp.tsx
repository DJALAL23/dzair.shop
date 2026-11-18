import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Copy, Info, Megaphone, ShoppingBag } from "lucide-react";
import { Alert, Badge, Button, Card, CellEmpty, Dialog, EmptyState, InfoTip, LinkButton, PageHeader, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableSkeleton, Tabs } from "@/components/ui";
import { canScope, RequireAuth, useIdentity } from "@/features/auth/components/RequireAuth";
import { DashboardPage } from "@/components/layout/page";
import { useLocale, useT } from "@/i18n/react";
import { formatDinars } from "@/features/finance/model";
import { relativeTime } from "@/lib/relative-time";
import { formatStoreDay, storeDay } from "@/lib/store-time";
import { wilayaLabel } from "@/lib/places";
import { META_URL_TEMPLATE } from "../../../../../cod-shared/marketing/meta/url-template";
import { getAdsReport } from "../api";
import { formatIn } from "./RealCostSheet";
import { COLUMN_SETS, healthOf, lastSyncedAt, metaCharged, metaSays, PERIODS, perUnit, periodDays, rowsAt, spendParts, totalsOf, verdictOf, type ColumnKey, type ColumnSet, type HealthItem, type Level, type PeriodKey, type Verdict } from "../report-model";
import type { AdsReport, ProductRow, ReportPart, ReportRow } from "../types";

type View = Level | "product" | "wilaya";
type Within = { campaignId?: string; campaignName?: string; adsetId?: string; adsetName?: string };
type T = ReturnType<typeof useT>;
type Locale = ReturnType<typeof useLocale>;

const COLUMNS_KEY = "wocart.ads.columns";
const MOBILE_COLUMNS: Record<ColumnSet, readonly ColumnKey[]> = {
  profit: ["spend", "orders", "contribution"],
  funnel: ["spend", "link_clicks", "orders"],
  meta: ["spend", "meta_results", "orders"],
};

function readColumns(): ColumnSet {
  try {
    const saved = window.localStorage.getItem(COLUMNS_KEY);
    return saved === "funnel" || saved === "meta" ? saved : "profit";
  } catch {
    return "profit";
  }
}

/**
 * The ads report: what the ads spent and what they really brought. The few
 * numbers that matter on top, one table to drill into, and everything that
 * keeps the numbers from being whole in one Data health panel.
 */
function Gated() {
  const t = useT("ads");
  const common = useT("common");
  const locale = useLocale();
  const identity = useIdentity();
  const canRead = canScope(identity, "finance:read");
  const [period, setPeriod] = useState<PeriodKey>("30d");
  const [view, setView] = useState<View>("campaign");
  const [within, setWithin] = useState<Within>({});
  const [columns, setColumns] = useState<ColumnSet>("profit");
  const [healthOpen, setHealthOpen] = useState(false);
  const [report, setReport] = useState<AdsReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const days = periodDays(period, storeDay());

  useEffect(() => setColumns(readColumns()), []);

  useEffect(() => {
    if (!canRead) return;
    let current = true;
    setReport(null);
    setFailed(false);
    getAdsReport(days.from, days.to)
      .then((loaded) => current && setReport(loaded))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [canRead, period, version]);

  if (!canRead) {
    return (
      <DashboardPage>
        <Alert tone="critical">{t("page.no_access")}</Alert>
      </DashboardPage>
    );
  }

  const followed = report?.accounts.filter((a) => a.followed) ?? [];
  const ready = report !== null && followed.length > 0;
  const health = report ? healthOf(report) : null;

  function chooseColumns(next: ColumnSet) {
    setColumns(next);
    try {
      window.localStorage.setItem(COLUMNS_KEY, next);
    } catch {
      // Only a convenience: the choice is not kept.
    }
  }

  function open(row: ReportRow) {
    if (row.level === "campaign") {
      setWithin({ campaignId: row.id, campaignName: row.name });
      setView("adset");
    } else if (row.level === "adset") {
      const campaign = report?.campaigns.find((c) => c.id === row.campaignId);
      setWithin({ campaignId: row.campaignId ?? undefined, campaignName: campaign?.name ?? within.campaignName, adsetId: row.id, adsetName: row.name });
      setView("ad");
    }
  }

  return (
    <DashboardPage>
      <PageHeader title={t("page.title")} subtitle={t("page.subtitle")} className="mb-5" actions={ready ? <SyncStamp at={lastSyncedAt(report)} /> : undefined} />
      <div className="@container space-y-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Tabs<PeriodKey> label={t("page.period")} value={period} onChange={setPeriod} items={PERIODS.map((key) => ({ key, label: t(`page.periods.${key}`) }))} />
          <span className="text-xs text-muted-foreground">{t("page.dates", { from: formatStoreDay(days.from, locale), to: formatStoreDay(days.to, locale) })}</span>
          {ready && <ShownAccounts names={followed.map((a) => a.name)} />}
          {ready && health && <HealthButton fix={health.fix.length} onOpen={() => setHealthOpen(true)} />}
        </div>

        {failed ? (
          <Alert role="alert" tone="critical">
            <p className="flex-1 font-semibold">{t("page.load_error")}</p>
            <button type="button" onClick={() => setVersion((v) => v + 1)} className="text-xs font-semibold underline underline-offset-4">
              {common("retry")}
            </button>
          </Alert>
        ) : !report ? (
          <div className="space-y-4" role="status" aria-busy="true">
            <div className="h-28 shimmer rounded-xl" />
            <Card flush className="overflow-hidden">
              <TableSkeleton rows={5} columns={7} />
            </Card>
          </div>
        ) : !ready ? (
          <Onboarding />
        ) : (
          <>
            <Kpis report={report} />
            <Card flush className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                <Tabs<View>
                  label={t("table.level")}
                  value={view}
                  onChange={(next) => {
                    setView(next);
                    if (next === "campaign") setWithin({});
                  }}
                  items={[
                    { key: "campaign", label: t("table.levels.campaign"), count: report.campaigns.length },
                    { key: "adset", label: t("table.levels.adset"), count: report.adsets.length },
                    { key: "ad", label: t("table.levels.ad"), count: report.ads.length },
                    { key: "product", label: t("table.levels.product"), count: report.products?.length },
                    { key: "wilaya", label: t("table.levels.wilaya") },
                  ]}
                />
                {view !== "product" && view !== "wilaya" && (
                  <Select size="sm" aria-label={t("table.columns")} prefix={<span className="text-muted-foreground">{t("table.columns")}</span>} value={columns} onChange={(event) => chooseColumns(event.currentTarget.value as ColumnSet)}>
                    {(Object.keys(COLUMN_SETS) as ColumnSet[]).map((key) => (
                      <option key={key} value={key}>
                        {t(`table.sets.${key}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              {view !== "product" && view !== "wilaya" && within.campaignId && (
                <Breadcrumb
                  within={within}
                  onAll={() => {
                    setWithin({});
                    setView("campaign");
                  }}
                  onCampaign={() => {
                    setWithin({ campaignId: within.campaignId, campaignName: within.campaignName });
                    setView("adset");
                  }}
                />
              )}
              {view === "wilaya" ? (
                <WilayaTable report={report} />
              ) : view === "product" ? (
                <ProductTable products={report.products} />
              ) : (
                <LevelTable rows={rowsAt(report, view, within)} level={view} columns={columns} onOpen={open} />
              )}
            </Card>
          </>
        )}
      </div>
      {healthOpen && health && <HealthPanel health={health} onClose={() => setHealthOpen(false)} />}
    </DashboardPage>
  );
}

/** The ad accounts the page counts: the followed ones, with the way to change them. */
function ShownAccounts({ names }: { names: string[] }) {
  const t = useT("ads");
  const locale = useLocale();
  const list = new Intl.ListFormat(locale, { style: "short", type: "conjunction" }).format(names);
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="truncate max-w-64" title={list}>
        {t("page.accounts", { names: list })}
      </span>
      <InfoTip label={t("page.accounts_label")}>{t("page.accounts_tip")}</InfoTip>
      <a href="/apps/meta?tab=ads" className="shrink-0 font-medium text-foreground underline-offset-4 hover:underline">
        {t("page.change_accounts")}
      </a>
    </span>
  );
}

function SyncStamp({ at }: { at: string | null }) {
  const t = useT("ads");
  const locale = useLocale();
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden="true" className={`size-1.5 rounded-full ${at ? "bg-[var(--tone-success-text)]" : "bg-[var(--tone-warning-text)]"}`} />
      {at ? t("page.updated", { time: relativeTime(at, locale) }) : t("page.syncing")}
    </span>
  );
}

function HealthButton({ fix, onOpen }: { fix: number; onOpen: () => void }) {
  const t = useT("ads");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="ms-auto inline-flex h-8 items-center gap-2 rounded-full bg-card px-3 text-sm font-medium text-foreground shadow-button transition-colors hover:bg-subtle pointer-coarse:h-10"
    >
      <span aria-hidden="true" className={`size-2 rounded-full ${fix > 0 ? "bg-[var(--tone-warning-text)]" : "bg-[var(--tone-success-text)]"}`} />
      {fix > 0 ? t("health.button_fix", { count: fix }) : t("health.button_ok")}
      <ChevronRight size={14} aria-hidden="true" className="text-muted-foreground rtl:rotate-180" />
    </button>
  );
}

function Onboarding() {
  const t = useT("ads");
  return (
    <Card>
      <div className="mx-auto flex max-w-xl flex-col items-center py-8 text-center">
        <span aria-hidden="true" className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
          <Megaphone size={20} />
        </span>
        <h2 className="mt-4 text-lg font-semibold text-foreground">{t("page.empty_title")}</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">{t("page.empty_body")}</p>
        <ol className="mt-6 grid w-full gap-2 text-start sm:grid-cols-3">
          {[1, 2, 3].map((step) => (
            <li key={step} className="flex items-start gap-2.5 rounded-lg border border-border p-3 text-sm text-foreground">
              <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground text-[11px] font-semibold text-background">
                {step}
              </span>
              {t(`page.empty_step_${step}`)}
            </li>
          ))}
        </ol>
        <LinkButton href="/apps/meta?tab=ads" className="mt-6">
          {t("page.empty_action")}
        </LinkButton>
      </div>
    </Card>
  );
}

function Kpis({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const locale = useLocale();
  const { metrics: m, derived: d } = report.totals;
  const spend = spendParts(m);
  const meta = metaSays(report.totals);
  const finished = m.delivered + m.returned + m.cancelled + m.deliveryCancelled;
  const money = (value: number | null) => (value === null ? "—" : formatDinars(value, locale));
  const extraForeign = spend.foreign.slice(spend.dinars !== null ? 0 : 1);
  const charged = metaCharged(m);
  const items: { key: string; label: string; tip: string; value: ReactNode; hint?: ReactNode; tone?: "success" | "critical"; progress?: number }[] = [
    {
      key: "spend",
      label: t("kpi.spend"),
      tip: t("kpi.spend_tip"),
      value: spend.dinars !== null ? formatDinars(spend.dinars, locale) : formatForeign(spend.foreign[0], locale),
      hint:
        extraForeign.length > 0 ? (
          <span className="text-tone-warning-text">{t("kpi.spend_unrated", { amount: `⁦${extraForeign.map((f) => formatForeign(f, locale)).join(" + ")}⁩` })}</span>
        ) : charged ? (
          t("kpi.meta_charged", { amount: `⁦${charged.map((f) => formatIn(f.amount, f.currency, locale)).join(" + ")}⁩` })
        ) : undefined,
    },
    { key: "orders", label: t("kpi.orders"), tip: t("kpi.orders_tip"), value: m.orders.toLocaleString(numberLocale(locale)), hint: meta ? t(`kpi.meta_${meta.kind}`, { count: meta.count }) : t("kpi.meta_none") },
    { key: "cost_per_order", label: t("kpi.cost_per_order"), tip: t("kpi.cost_per_order_tip"), value: money(d.costPerOrder), hint: d.confirmationRate !== null ? t("kpi.confirmed", { rate: percent(d.confirmationRate, locale) }) : undefined },
    {
      key: "delivered",
      label: t("kpi.delivered"),
      tip: t("kpi.delivered_tip"),
      value: m.delivered.toLocaleString(numberLocale(locale)),
      hint: d.deliveryRate !== null ? t("kpi.delivery_rate", { rate: percent(d.deliveryRate, locale) }) : t("kpi.finished", { finished, total: m.orders }),
      progress: m.orders > 0 && finished < m.orders ? finished / m.orders : undefined,
    },
    { key: "cost_per_delivered", label: t("kpi.cost_per_delivered"), tip: t("kpi.cost_per_delivered_tip"), value: money(d.costPerDelivered) },
    {
      key: "contribution",
      label: t("kpi.contribution"),
      tip: t("kpi.contribution_tip"),
      value: money(d.contribution),
      hint: d.contribution === null ? <span className="text-tone-warning-text">{t("kpi.needs_rate", { currencies: m.unratedSpend.map((x) => x.currency).join(", ") })}</span> : t("kpi.contribution_hint"),
      tone: d.contribution === null ? undefined : d.contribution >= 0 ? "success" : "critical",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border shadow-card @2xl:grid-cols-3 @5xl:grid-cols-6">
      {items.map(({ key, label, tip, value, hint, tone, progress }) => (
        <div key={key} className="flex min-w-0 flex-col bg-card p-4">
          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground @md:text-sm">
            <span className="truncate">{label}</span>
            <InfoTip label={label}>{tip}</InfoTip>
          </span>
          <span className={`mt-2 truncate text-xl font-semibold leading-none tabular-nums @md:text-2xl ${tone === "success" ? "text-tone-success-text" : tone === "critical" ? "text-tone-critical-text" : "text-foreground"}`}>{value}</span>
          {progress !== undefined && (
            <span aria-hidden="true" className="mt-2.5 h-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-foreground/60" style={{ width: `${Math.max(progress * 100, 3)}%` }} />
            </span>
          )}
          {hint && <span className="mt-2 line-clamp-2 text-xs text-muted-foreground">{hint}</span>}
        </div>
      ))}
    </div>
  );
}

function Breadcrumb({ within, onAll, onCampaign }: { within: Within; onAll: () => void; onCampaign: () => void }) {
  const t = useT("ads");
  const crumb = "max-w-[16rem] truncate rounded-md px-1.5 py-0.5 hover:bg-foreground/[0.05] hover:text-foreground";
  return (
    <nav aria-label={t("table.level")} className="flex min-w-0 items-center gap-1 border-b border-border px-3 py-2 text-sm text-muted-foreground">
      <button type="button" onClick={onAll} className={crumb}>
        {t("table.all")}
      </button>
      <ChevronRight size={13} aria-hidden="true" className="shrink-0 rtl:rotate-180" />
      {within.adsetId ? (
        <>
          <button type="button" onClick={onCampaign} className={crumb}>
            <bdi>{within.campaignName}</bdi>
          </button>
          <ChevronRight size={13} aria-hidden="true" className="shrink-0 rtl:rotate-180" />
          <span className="max-w-[16rem] truncate px-1.5 font-medium text-foreground" aria-current="page">
            <bdi>{within.adsetName}</bdi>
          </span>
        </>
      ) : (
        <span className="max-w-[16rem] truncate px-1.5 font-medium text-foreground" aria-current="page">
          <bdi>{within.campaignName}</bdi>
        </span>
      )}
    </nav>
  );
}

/** A column's header: its name, and what it means behind an ⓘ. */
function Head({ label, tip, numeric = true }: { label: string; tip: string; numeric?: boolean }) {
  return (
    <TableHead numeric={numeric} wrap className={numeric ? "min-w-24 max-w-32" : undefined}>
      <span className={`inline-flex items-end gap-1 ${numeric ? "justify-end" : ""}`}>
        <span className="leading-tight">{label}</span>
        <InfoTip label={label}>{tip}</InfoTip>
      </span>
    </TableHead>
  );
}

function cellOf(key: ColumnKey, part: ReportPart, t: T, locale: Locale): ReactNode {
  const { metrics: m, derived: d } = part;
  const money = (value: number | null) => (value === null ? <CellEmpty /> : formatDinars(value, locale));
  const count = (value: number) => value.toLocaleString(numberLocale(locale));
  const meta = metaSays(part);
  switch (key) {
    case "spend":
      return d.spend === null ? <span className="text-tone-warning-text">{formatSpend(m, locale)}</span> : money(d.spend);
    case "orders":
      return count(m.orders);
    case "cost_per_order":
      return money(d.costPerOrder);
    case "delivered":
      return count(m.delivered);
    case "delivery_rate":
      return d.deliveryRate === null ? <CellEmpty /> : percent(d.deliveryRate, locale);
    case "cost_per_delivered":
      return money(d.costPerDelivered);
    case "contribution":
      return d.contribution === null ? <CellEmpty /> : <span className={d.contribution < 0 ? "text-tone-critical-text" : "text-tone-success-text"}>{formatDinars(d.contribution, locale)}</span>;
    case "impressions":
      return count(m.impressions);
    case "link_clicks":
      return count(m.linkClicks);
    case "cost_per_click":
      return money(perUnit(d.spend, m.linkClicks));
    case "click_to_order":
      return d.clickToOrder === null ? <CellEmpty /> : percent(d.clickToOrder, locale, 1);
    case "confirmation_rate":
      return d.confirmationRate === null ? <CellEmpty /> : percent(d.confirmationRate, locale);
    case "meta_results":
      return meta ? t(`table.meta_${meta.kind}`, { count: meta.count }) : <CellEmpty />;
    case "meta_cost_per_result":
      return meta ? money(perUnit(d.spend, meta.count)) : <CellEmpty />;
  }
}

function LevelTable({ rows, level, columns, onOpen }: { rows: ReportRow[]; level: Level; columns: ColumnSet; onOpen: (row: ReportRow) => void }) {
  const t = useT("ads");
  const locale = useLocale();
  if (rows.length === 0) return <EmptyState compact icon={<Megaphone />} title={t("table.no_rows_title")} description={t("table.no_rows_body")} />;
  const opens = level !== "ad";
  const keys = COLUMN_SETS[columns];
  const total = totalsOf(rows);

  return (
    <>
      <ul className="divide-y divide-border @3xl:hidden">
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" disabled={!opens} onClick={() => onOpen(row)} className="flex w-full items-start gap-3 px-4 py-3.5 text-start transition-colors enabled:active:bg-subtle">
              <Thumb row={row} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">
                  <bdi>{row.name}</bdi>
                </span>
                <RowStatus row={row} withTip={false} />
                <MiniStats items={MOBILE_COLUMNS[columns].map((key) => ({ label: t(`table.col.${key}`), value: cellOf(key, row, t, locale) }))} />
              </span>
              {opens && <ChevronRight size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground rtl:rotate-180" />}
            </button>
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto @3xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t(`table.name.${level}`)}</TableHead>
              {keys.map((key) => (
                <Head key={key} label={t(`table.col.${key}`)} tip={t(`table.tip.${key}`)} />
              ))}
              {opens && (
                <TableHead className="w-px">
                  <span className="sr-only">{t("table.open")}</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} onClick={opens ? () => onOpen(row) : undefined} className={opens ? "cursor-pointer" : undefined}>
                <TableCell className="w-full max-w-96">
                  <div className="flex items-center gap-3">
                    <Thumb row={row} />
                    <div className="min-w-0 max-w-56 @5xl:max-w-72">
                      <span className="block truncate font-medium text-foreground" title={row.name}>
                        <bdi>{row.name}</bdi>
                      </span>
                      <RowStatus row={row} />
                    </div>
                  </div>
                </TableCell>
                {keys.map((key) => (
                  <TableCell key={key} numeric>
                    {cellOf(key, row, t, locale)}
                  </TableCell>
                ))}
                {opens && (
                  <TableCell className="w-px">
                    <ChevronRight size={15} aria-hidden="true" className="text-muted-foreground rtl:rotate-180" />
                  </TableCell>
                )}
              </TableRow>
            ))}
            {rows.length > 1 && (
              <TableRow className="bg-subtle/70 font-semibold hover:bg-subtle/70">
                <TableCell>{t("table.total")}</TableCell>
                {keys.map((key) => (
                  <TableCell key={key} numeric>
                    {cellOf(key, total, t, locale)}
                  </TableCell>
                ))}
                {opens && <TableCell className="w-px" />}
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/** Three labelled numbers under a row's name, on a phone. */
function MiniStats({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <span className="mt-2.5 grid grid-cols-3 gap-2">
      {items.map(({ label, value }) => (
        <span key={label} className="min-w-0">
          <span className="block truncate text-[11px] text-muted-foreground">{label}</span>
          <span className="block truncate text-sm font-semibold tabular-nums text-foreground">{value}</span>
        </span>
      ))}
    </span>
  );
}

const STATUSES = new Set(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "WITH_ISSUES", "DISAPPROVED", "PENDING_REVIEW", "IN_PROCESS"]);
const statusKey = (status: string) => (STATUSES.has(status) ? status.toLowerCase() : "other");
const STATUS_DOT: Record<string, string> = {
  active: "bg-[var(--tone-success-text)]",
  with_issues: "bg-[var(--tone-critical-text)]",
  disapproved: "bg-[var(--tone-critical-text)]",
  pending_review: "bg-[var(--tone-warning-text)]",
  in_process: "bg-[var(--tone-warning-text)]",
};

function RowStatus({ row, withTip = true }: { row: ReportRow; withTip?: boolean }) {
  const t = useT("ads");
  const key = row.effectiveStatus ? statusKey(row.effectiveStatus) : null;
  // Only a running ad can still be fixed; on a paused or archived one the warning is noise (Data health counts active ads too).
  const untemplated = row.level === "ad" && row.carriesAdId === false && key === "active";
  if (!key && !untemplated) return null;
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      {key && (
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-1.5 rounded-full ${STATUS_DOT[key] ?? "bg-muted-foreground/50"}`} />
          {t(`table.status.${key}`)}
        </span>
      )}
      {untemplated && (
        <span className="inline-flex items-center gap-1 text-tone-warning-text" onClick={(event) => event.stopPropagation()}>
          <AlertTriangle size={12} aria-hidden="true" />
          {t("table.no_template")}
          {withTip && <InfoTip label={t("table.no_template")}>{t("table.no_template_tip")}</InfoTip>}
        </span>
      )}
    </span>
  );
}

const VERDICT_TONES: Record<Exclude<Verdict, "no_spend">, "success" | "critical" | "warning" | "neutral"> = { under: "success", over: "critical", no_orders: "critical", too_early: "neutral", unrated: "warning" };

function VerdictBadge({ row }: { row: ProductRow }) {
  const t = useT("ads");
  const verdict = verdictOf(row);
  return verdict === "no_spend" ? null : (
    <Badge tone={VERDICT_TONES[verdict]} size="sm">
      {t(`products.verdict.${verdict}`)}
    </Badge>
  );
}

/** Each product's ads cost per order beside its break-even: the most an order of it can cost in ads without losing money. */
function ProductTable({ products }: { products: ProductRow[] | null | undefined }) {
  const t = useT("ads");
  const locale = useLocale();
  const money = (value: number | null) => (value === null ? <CellEmpty /> : formatDinars(value, locale));
  if (products === null) return <EmptyState compact icon={<ShoppingBag />} title={t("products.too_long")} />;
  if (!products || products.length === 0) return <EmptyState compact icon={<ShoppingBag />} title={t("table.no_rows_title")} description={t("table.no_rows_body")} />;
  const name = (row: ProductRow) => (
    <>
      <span className="block truncate font-medium text-foreground">
        <bdi>{row.name}</bdi>
      </span>
      {row.productId === null && <span className="block text-xs text-muted-foreground">{t("products.deleted")}</span>}
    </>
  );
  const spend = (row: ProductRow) => (row.spend === null ? <span className="text-tone-warning-text">—</span> : money(row.spend));
  return (
    <>
      <ul className="divide-y divide-border @3xl:hidden">
        {products.map((row) => (
          <li key={row.productId ?? `name:${row.name}`} className="px-4 py-3.5">
            <div className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0">{name(row)}</span>
              <span className="shrink-0">
                <VerdictBadge row={row} />
              </span>
            </div>
            <MiniStats
              items={[
                { label: t("products.col.per_ad_order"), value: row.spend === 0 ? <CellEmpty /> : money(row.costPerAdOrder) },
                { label: t("products.col.break_even"), value: money(row.breakEven) },
                { label: t("products.col.orders"), value: row.orders.toLocaleString(numberLocale(locale)) },
              ]}
            />
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto @3xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t("products.col.product")}</TableHead>
              <Head label={t("products.col.orders")} tip={t("products.tip.orders")} />
              <Head label={t("products.col.ad_orders")} tip={t("products.tip.ad_orders")} />
              <Head label={t("products.col.spend")} tip={t("products.tip.spend")} />
              <Head label={t("products.col.per_ad_order")} tip={t("products.tip.per_ad_order")} />
              <Head label={t("products.col.break_even")} tip={t("products.tip.break_even")} />
              <Head label={t("products.col.verdict")} tip={t("products.tip.verdict")} numeric={false} />
              <Head label={t("products.col.delivery_rate")} tip={t("products.tip.delivery_rate")} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.map((row) => (
              <TableRow key={row.productId ?? `name:${row.name}`}>
                <TableCell className="w-full max-w-80">{name(row)}</TableCell>
                <TableCell numeric>{row.orders}</TableCell>
                <TableCell numeric>{row.adOrders}</TableCell>
                <TableCell numeric>{spend(row)}</TableCell>
                <TableCell numeric>{row.spend === 0 ? <CellEmpty /> : money(row.costPerAdOrder)}</TableCell>
                <TableCell numeric className={row.breakEven !== null && row.breakEven < 0 ? "text-tone-critical-text" : undefined}>
                  {money(row.breakEven)}
                </TableCell>
                <TableCell>{verdictOf(row) === "no_spend" ? <CellEmpty /> : <VerdictBadge row={row} />}</TableCell>
                <TableCell numeric>{row.deliveryRate === null ? <CellEmpty /> : percent(row.deliveryRate, locale)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/** Meta's spend in each region beside the orders from that wilaya: the cost per delivered order where it was spent. */
function WilayaTable({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const locale = useLocale();
  const money = (value: number | null) => (value === null ? <CellEmpty /> : formatDinars(value, locale));
  const name = (id: number | null) => (id === null ? t("table.wilaya_unknown") : wilayaLabel(id, String(id), locale) ?? String(id));
  const spend = (w: ReportPart) => (w.metrics.spendOwn.length === 0 ? <CellEmpty /> : formatSpend(w.metrics, locale));
  if (report.wilayas.length === 0) return <EmptyState compact icon={<Megaphone />} title={t("table.no_rows_title")} description={t("table.no_rows_body")} />;
  return (
    <>
      <p className="flex items-start gap-2 border-b border-border px-4 py-2.5 text-xs text-muted-foreground @3xl:hidden">
        <Info size={13} aria-hidden="true" className="mt-px shrink-0" />
        {t("table.wilaya_tip")}
      </p>
      <ul className="divide-y divide-border @3xl:hidden">
        {report.wilayas.map((w) => (
          <li key={w.wilayaId ?? "none"} className="px-4 py-3.5">
            <span className="block truncate text-sm font-medium text-foreground">{name(w.wilayaId)}</span>
            <MiniStats
              items={[
                { label: t("table.col.spend"), value: spend(w) },
                { label: t("table.col.orders"), value: w.metrics.orders },
                { label: t("table.col.cost_per_delivered"), value: money(w.derived.costPerDelivered) },
              ]}
            />
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto @3xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Head label={t("table.wilaya")} tip={t("table.wilaya_tip")} numeric={false} />
              <Head label={t("table.col.spend")} tip={t("table.tip.spend")} />
              <Head label={t("table.col.link_clicks")} tip={t("table.tip.link_clicks")} />
              <Head label={t("table.col.orders")} tip={t("table.tip.orders")} />
              <Head label={t("table.col.delivered")} tip={t("table.tip.delivered")} />
              <Head label={t("table.col.delivery_rate")} tip={t("table.tip.delivery_rate")} />
              <Head label={t("table.col.cost_per_delivered")} tip={t("table.tip.cost_per_delivered")} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.wilayas.map((w) => (
              <TableRow key={w.wilayaId ?? "none"}>
                <TableCell className="w-full max-w-80">
                  <span className="block truncate font-medium text-foreground">{name(w.wilayaId)}</span>
                </TableCell>
                <TableCell numeric>{spend(w)}</TableCell>
                <TableCell numeric>{w.metrics.linkClicks}</TableCell>
                <TableCell numeric>{w.metrics.orders}</TableCell>
                <TableCell numeric>{w.metrics.delivered}</TableCell>
                <TableCell numeric>{w.derived.deliveryRate === null ? <CellEmpty /> : percent(w.derived.deliveryRate, locale)}</TableCell>
                <TableCell numeric>{money(w.derived.costPerDelivered)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/** Everything that keeps the numbers from being whole: what to fix, with its fix; what is good to know; what works. */
function HealthPanel({ health, onClose }: { health: ReturnType<typeof healthOf>; onClose: () => void }) {
  const t = useT("ads");
  const locale = useLocale();
  const accounts = <LinkButton href="/apps/meta?tab=ads" size="sm" variant="secondary">{t("health.open_accounts")}</LinkButton>;
  const item = (entry: HealthItem): { title: string; body: string; action?: ReactNode } => {
    switch (entry.kind) {
      case "unrated":
        return { title: t("health.unrated_title", { currencies: entry.currencies.join(", ") }), body: t("health.unrated_body"), action: <LinkButton href="/finance/costs" size="sm" variant="secondary">{t("health.set_rate")}</LinkButton> };
      case "untemplated":
        return { title: t("health.untemplated_title", { count: entry.count }), body: t("health.untemplated_body", { names: entry.names.join(", ") }), action: <CopyTemplate /> };
      case "ad_orders_without_ad":
        return { title: t("health.ad_orders_title", { count: entry.count }), body: t("health.ad_orders_body"), action: <CopyTemplate /> };
      case "sync_errors":
        return { title: t("health.sync_title", { count: entry.count }), body: t("health.sync_body"), action: accounts };
      case "unknown_cost":
        return { title: t("health.unknown_cost_title", { count: entry.units }), body: t("health.unknown_cost_body"), action: <LinkButton href="/products" size="sm" variant="secondary">{t("health.open_products")}</LinkButton> };
      case "without_orders":
        return { title: t("health.without_orders_title", { count: entry.ads, amount: formatSpend(entry.spend, locale) }), body: t("health.without_orders_body") };
      case "unknown_ads":
        return { title: t("health.unknown_ads_title", { count: entry.orders }), body: t("health.unknown_ads_body"), action: accounts };
      case "at_meta_price":
        return { title: t("health.at_meta_price_title", { names: entry.names.join(", ") }), body: t("health.at_meta_price_body"), action: <LinkButton href="/apps/meta?tab=ads" size="sm" variant="secondary">{t("real_cost.set")}</LinkButton> };
      case "repeat_orders":
        return { title: t("health.repeat_title", { count: entry.orders }), body: t("health.repeat_body"), action: <LinkButton href="/orders?samePhone=true" size="sm" variant="secondary">{t("health.repeat_open")}</LinkButton> };
      case "unfollowed_orders":
        return { title: t("health.unfollowed_title", { count: entry.orders }), body: t("health.unfollowed_body"), action: accounts };
      case "estimated_delivery":
        return { title: t("health.estimated_title", { amount: formatDinars(entry.amount, locale) }), body: t("health.estimated_body") };
      case "unknown_delivery":
        return { title: t("health.unknown_delivery_title", { count: entry.parcels }), body: t("health.unknown_delivery_body") };
      case "maturing":
        return { title: entry.share === 0 ? t("health.maturing_none_title") : t("health.maturing_title", { share: percent(entry.share, locale) }), body: t("health.maturing_body") };
    }
  };
  const group = (title: string, entries: HealthItem[], tone: "warning" | "info") =>
    entries.length > 0 && (
      <section>
        <h3 className="mb-2 text-xs font-semibold text-muted-foreground">{title}</h3>
        <ul className="space-y-2">
          {entries.map((entry) => {
            const { title: heading, body, action } = item(entry);
            const Icon = tone === "warning" ? AlertTriangle : Info;
            return (
              <li key={entry.kind} className="flex gap-3 rounded-lg border border-border p-3">
                <Icon size={16} aria-hidden="true" className={`mt-0.5 shrink-0 ${tone === "warning" ? "text-tone-warning-text" : "text-muted-foreground"}`} />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{heading}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{body}</p>
                  {action && <div className="mt-2.5">{action}</div>}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    );
  return (
    <Dialog open onClose={onClose} placement="end" title={t("health.title")} description={t("health.subtitle")} icon={<CheckCircle2 size={17} aria-hidden="true" />}>
      <div className="space-y-6">
        {group(t("health.fix"), health.fix, "warning")}
        {group(t("health.know"), health.know, "info")}
        {health.ok.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-semibold text-muted-foreground">{t("health.ok")}</h3>
            <ul className="space-y-2">
              {health.ok.map((check) => (
                <li key={check} className="flex items-start gap-2.5 text-sm text-foreground">
                  <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-tone-success-text" />
                  {t(`health.ok_${check}`)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}

function CopyTemplate() {
  const t = useT("ads");
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(META_URL_TEMPLATE);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <Button type="button" size="sm" variant="secondary" onClick={() => void copy()}>
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied ? t("health.copied") : t("health.copy_template")}
    </Button>
  );
}

function Thumb({ row }: { row: ReportRow }) {
  const [broken, setBroken] = useState(false);
  if (row.level !== "ad") return null;
  return row.thumbnailUrl && !broken ? (
    <img src={row.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-10 shrink-0 rounded-md border border-border object-cover" />
  ) : (
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-muted text-muted-foreground">
      <Megaphone size={15} />
    </span>
  );
}

const numberLocale = (locale: string) => (locale === "ar" ? "ar-DZ" : locale);

/** "1,784 DA + 12.40 USD": dinars, then each currency left without a rate, in its own money. */
function formatSpend(metrics: { spendDzd: number; unratedSpend: { currency: string; amount: number }[] }, locale: Locale): string {
  const { dinars, foreign } = spendParts(metrics);
  const own = foreign.map((m) => formatForeign(m, locale));
  const text = [dinars !== null ? formatDinars(dinars, locale) : null, ...own].filter(Boolean).join(" + ");
  // One left-to-right unit, so an Arabic sentence or cell never reorders "1,784 DA + 9.50 USD".
  return own.length > 0 ? `⁦${text}⁩` : text;
}

const formatForeign = (m: { currency: string; amount: number }, locale: string) =>
  `${new Intl.NumberFormat(numberLocale(locale), { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(m.amount)} ${m.currency}`;

const percent = (value: number, locale: string, digits = 0) => new Intl.NumberFormat(numberLocale(locale), { style: "percent", maximumFractionDigits: digits }).format(value);

export default function AdsPageApp() {
  return (
    <RequireAuth>
      <Gated />
    </RequireAuth>
  );
}
