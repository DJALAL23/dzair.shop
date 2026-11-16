import { useEffect, useState } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, ChevronRight, Megaphone, PackageCheck, ShoppingBag, Wallet, X } from "lucide-react";
import { Alert, Badge, Card, CellEmpty, EmptyState, LinkButton, PageHeader, StatStrip, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableSkeleton, Tabs } from "@/components/ui";
import { canScope, RequireAuth, useIdentity } from "@/features/auth/components/RequireAuth";
import { DashboardPage } from "@/components/layout/page";
import { useLocale, useT } from "@/i18n/react";
import { formatDinars } from "@/features/finance/model";
import { formatStoreDay, storeDay } from "@/lib/store-time";
import { wilayaLabel } from "@/lib/places";
import { getAdsReport } from "../api";
import { metaSays, noticesOf, PERIODS, periodDays, rowsAt, spendParts, verdictOf, type Level, type Notice, type PeriodKey, type Verdict } from "../report-model";
import type { AdsReport, ProductRow, ReportRow } from "../types";

/**
 * The ads report: what the ads spent and what they really brought. The
 * orders placed in the period, tied to their ad by its click and followed to
 * delivery, beside the spend; Meta's own count apart. What is missing or not
 * final is said first.
 */
function Gated() {
  const t = useT("ads");
  const common = useT("common");
  const locale = useLocale();
  const identity = useIdentity();
  const canRead = canScope(identity, "finance:read");
  const [period, setPeriod] = useState<PeriodKey>("30d");
  const [level, setLevel] = useState<Level | "wilaya" | "product">("campaign");
  const [within, setWithin] = useState<{ campaignId?: string; adsetId?: string; label?: string }>({});
  const [report, setReport] = useState<AdsReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const days = periodDays(period, storeDay());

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
        <Alert tone="critical">{t("report.no_access")}</Alert>
      </DashboardPage>
    );
  }

  const followed = report?.accounts.filter((a) => a.followed) ?? [];
  const open = (row: ReportRow) => {
    if (row.level === "campaign") {
      setWithin({ campaignId: row.id, label: row.name });
      setLevel("adset");
    } else if (row.level === "adset") {
      setWithin({ campaignId: row.campaignId ?? undefined, adsetId: row.id, label: row.name });
      setLevel("ad");
    }
  };

  return (
    <DashboardPage>
      <PageHeader title={t("report.title")} subtitle={t("report.subtitle")} className="mb-4" />
      <div className="@container space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs<PeriodKey> label={t("report.period")} value={period} onChange={setPeriod} items={PERIODS.map((key) => ({ key, label: t(`report.periods.${key}`) }))} />
          <span className="text-xs text-muted-foreground">{t("report.dates", { from: formatStoreDay(days.from, locale), to: formatStoreDay(days.to, locale) })}</span>
        </div>

        {failed ? (
          <Alert role="alert" tone="critical">
            <p className="flex-1 font-semibold">{t("report.load_error")}</p>
            <button type="button" onClick={() => setVersion((v) => v + 1)} className="text-xs font-semibold underline underline-offset-4">
              {common("retry")}
            </button>
          </Alert>
        ) : !report ? (
          <div className="space-y-4" role="status" aria-busy="true">
            <div className="h-24 shimmer rounded-xl" />
            <Card flush className="overflow-hidden">
              <TableSkeleton rows={5} columns={6} />
            </Card>
          </div>
        ) : followed.length === 0 ? (
          <Card>
            <EmptyState icon={<Megaphone />} title={t("report.empty_title")} description={t("report.empty_body")} />
            <div className="-mt-6 flex justify-center pb-8">
              <LinkButton href="/apps/meta">{t("report.empty_action")}</LinkButton>
            </div>
          </Card>
        ) : (
          <>
            {noticesOf(report).map((notice) => (
              <NoticeLine key={notice.kind} notice={notice} />
            ))}
            <Summary report={report} />
            <Card flush className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                <Tabs<Level | "wilaya" | "product">
                  label={t("report.level")}
                  value={level}
                  onChange={(next) => {
                    setLevel(next);
                    if (next === "campaign") setWithin({});
                  }}
                  items={[
                    { key: "campaign", label: t("report.levels.campaign"), count: report.campaigns.length },
                    { key: "adset", label: t("report.levels.adset"), count: report.adsets.length },
                    { key: "ad", label: t("report.levels.ad"), count: report.ads.length },
                    { key: "wilaya", label: t("report.levels.wilaya") },
                    { key: "product", label: t("report.levels.product"), count: report.products?.length },
                  ]}
                />
                {within.label && (level === "adset" || level === "ad") && (
                  <button type="button" onClick={() => setWithin({})} className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs font-medium text-foreground">
                    <span dir="auto">{t("report.within", { name: within.label })}</span>
                    <X size={12} aria-hidden="true" />
                    <span className="sr-only">{t("report.clear_within")}</span>
                  </button>
                )}
              </div>
              {level === "wilaya" ? <WilayaTable report={report} /> : level === "product" ? <ProductTable products={report.products} /> : <ReportTable rows={rowsAt(report, level, within)} level={level} onOpen={open} />}
            </Card>
            <TrackingCard report={report} />
            <p className="text-xs text-muted-foreground">{t("report.footnote")}</p>
          </>
        )}
      </div>
    </DashboardPage>
  );
}

function NoticeLine({ notice }: { notice: Notice }) {
  const t = useT("ads");
  const locale = useLocale();
  const tone = notice.kind === "unrated" || notice.kind === "without_orders" ? "warning" : "info";
  const text =
    notice.kind === "unrated"
      ? t("notice.unrated", { currencies: notice.currencies.join(", ") })
      : notice.kind === "without_orders"
        ? `${t("notice.without_orders", { count: notice.ads, amount: formatSpend(notice.spend, locale) })}${notice.withoutTemplate > 0 ? ` ${t("notice.without_template", { count: notice.withoutTemplate })}` : ""}`
        : notice.kind === "unknown_ads"
          ? t("notice.unknown_ads", { count: notice.orders })
          : notice.kind === "estimated_delivery"
            ? t("notice.estimated_delivery", { amount: formatDinars(notice.amount, locale) })
            : notice.kind === "unknown_delivery"
              ? t("notice.unknown_delivery", { count: notice.parcels })
              : notice.kind === "unknown_cost"
                ? t("notice.unknown_cost", { count: notice.units })
                : notice.share === 0
                  ? t("notice.maturing_none")
                  : t("notice.maturing", { share: percent(notice.share, locale) });
  const action = notice.kind === "unrated" ? { href: "/finance/costs", label: t("notice.set_rate") } : notice.kind === "without_orders" && notice.withoutTemplate > 0 ? { href: "/apps/meta", label: t("notice.copy_template") } : null;
  return (
    <Alert tone={tone} role="status">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span>{text}</span>
        {action && (
          <LinkButton href={action.href} size="sm" variant="secondary">
            {action.label}
          </LinkButton>
        )}
      </div>
    </Alert>
  );
}

function Summary({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const locale = useLocale();
  const { metrics: m, derived: d } = report.totals;
  const meta = metaSays(report.totals);
  const spend = spendParts(m);
  return (
    <StatStrip
      items={[
        {
          label: t("report.stat.spend"),
          value: spend.dinars !== null ? formatDinars(spend.dinars, locale) : formatForeign(spend.foreign[0], locale),
          hint: spend.foreign.length > (spend.dinars !== null ? 0 : 1) ? t("report.stat.spend_unrated", { amount: `\u2066${spend.foreign.slice(spend.dinars !== null ? 0 : 1).map((f) => formatForeign(f, locale)).join(" + ")}\u2069` }) : undefined,
          icon: Wallet,
          tone: d.spend === null ? "warning" : "neutral",
        },
        { label: t("report.stat.orders"), value: m.orders.toLocaleString(locale), hint: meta ? t(`report.stat.meta_${meta.kind}`, { count: meta.count }) : t("report.stat.meta_none"), icon: ShoppingBag },
        { label: t("report.stat.delivered"), value: m.delivered.toLocaleString(locale), hint: d.deliveryRate === null ? t("report.stat.no_rate_yet") : t("report.stat.delivery_rate", { rate: percent(d.deliveryRate, locale) }), icon: PackageCheck },
        {
          label: t("report.stat.contribution"),
          value: d.contribution === null ? "—" : formatDinars(d.contribution, locale),
          hint: d.contribution === null ? t("report.stat.contribution_needs_rate") : d.costPerDelivered === null ? t("report.stat.contribution_hint") : t("report.stat.per_delivered", { amount: formatDinars(d.costPerDelivered, locale) }),
          icon: BarChart3,
          tone: d.contribution === null ? "neutral" : d.contribution >= 0 ? "success" : "critical",
        },
      ]}
    />
  );
}

/** "1,784 DA + 12.40 USD": dinars, then each currency left without a rate, in its own money. */
function formatSpend(metrics: { spendDzd: number; unratedSpend: { currency: string; amount: number }[] }, locale: string): string {
  const { dinars, foreign } = spendParts(metrics);
  const own = foreign.map((m) => formatForeign(m, locale));
  const text = [dinars !== null ? formatDinars(dinars, locale as never) : null, ...own].filter(Boolean).join(" + ");
  // One left-to-right unit, so an Arabic sentence or cell never reorders "1,784 DA + 9.50 USD".
  return own.length > 0 ? `\u2066${text}\u2069` : text;
}

const formatForeign = (m: { currency: string; amount: number }, locale: string) =>
  `${new Intl.NumberFormat(locale === "ar" ? "ar-DZ" : locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(m.amount)} ${m.currency}`;

const percent = (value: number, locale: string) => new Intl.NumberFormat(locale === "ar" ? "ar-DZ" : locale, { style: "percent", maximumFractionDigits: 0 }).format(value);

function ReportTable({ rows, level, onOpen }: { rows: ReportRow[]; level: Level; onOpen: (row: ReportRow) => void }) {
  const t = useT("ads");
  const locale = useLocale();
  const money = (value: number | null) => (value === null ? <CellEmpty /> : formatDinars(value, locale));
  const rate = (value: number | null) => (value === null ? <CellEmpty /> : percent(value, locale));
  if (rows.length === 0) return <EmptyState compact icon={<Megaphone />} title={t("report.no_rows_title")} description={t("report.no_rows_body")} />;
  const opens = level !== "ad";

  return (
    <>
      <ul className="divide-y divide-border @3xl:hidden">
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" disabled={!opens} onClick={() => onOpen(row)} className="flex w-full items-start gap-3 px-4 py-3 text-start transition-colors enabled:active:bg-subtle">
              <Thumb row={row} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground"><bdi>{row.name}</bdi></span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t("report.mobile_line", { spend: formatSpend(row.metrics, locale), orders: row.metrics.orders, delivered: row.metrics.delivered })}
                </span>
              </span>
              <span className={`shrink-0 text-sm tabular-nums ${row.derived.contribution !== null && row.derived.contribution < 0 ? "text-tone-critical-text" : "text-foreground"}`}>{row.derived.contribution === null ? "—" : formatDinars(row.derived.contribution, locale)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto @3xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t(`report.levels.${level}`)}</TableHead>
              <TableHead numeric>{t("report.col.spend")}</TableHead>
              <TableHead numeric>{t("report.col.orders")}</TableHead>
              <TableHead numeric>{t("report.col.confirmed")}</TableHead>
              <TableHead numeric>{t("report.col.delivered")}</TableHead>
              <TableHead numeric>{t("report.col.delivery_rate")}</TableHead>
              <TableHead numeric>{t("report.col.per_delivered")}</TableHead>
              <TableHead numeric>{t("report.col.contribution")}</TableHead>
              <TableHead numeric>{t("report.col.meta")}</TableHead>
              {opens && (
                <TableHead className="w-px">
                  <span className="sr-only">{t("report.open")}</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const meta = metaSays(row);
              return (
                <TableRow key={row.id} onClick={opens ? () => onOpen(row) : undefined} className={opens ? "cursor-pointer" : undefined}>
                  <TableCell className="w-full max-w-96">
                    <div className="flex items-center gap-3">
                      <Thumb row={row} />
                      <div className="min-w-0">
                        <span className="block truncate font-medium text-foreground"><bdi>{row.name}</bdi></span>
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          {row.effectiveStatus && <span>{t(`report.status.${statusKey(row.effectiveStatus)}`)}</span>}
                          {row.level === "ad" && row.carriesAdId === false && (
                            <Badge tone="warning" size="sm">
                              <AlertTriangle size={11} aria-hidden="true" />
                              {t("report.no_template")}
                            </Badge>
                          )}
                        </span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell numeric>{row.derived.spend === null ? <span className="text-tone-warning-text" title={t("report.stat.spend_partial")}>{formatSpend(row.metrics, locale)}</span> : money(row.derived.spend)}</TableCell>
                  <TableCell numeric>{row.metrics.orders}</TableCell>
                  <TableCell numeric>{rate(row.derived.confirmationRate)}</TableCell>
                  <TableCell numeric>{row.metrics.delivered}</TableCell>
                  <TableCell numeric>{rate(row.derived.deliveryRate)}</TableCell>
                  <TableCell numeric>{money(row.derived.costPerDelivered)}</TableCell>
                  <TableCell numeric className={row.derived.contribution !== null && row.derived.contribution < 0 ? "text-tone-critical-text" : undefined}>{money(row.derived.contribution)}</TableCell>
                  <TableCell numeric>{meta ? <span className="text-muted-foreground">{t(`report.meta_${meta.kind}`, { count: meta.count })}</span> : <CellEmpty />}</TableCell>
                  {opens && (
                    <TableCell className="w-px">
                      <ChevronRight size={15} aria-hidden="true" className="text-muted-foreground rtl:rotate-180" />
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/** What keeps the numbers from being whole: each line green when nothing is wrong, with its fix when something is. */
function TrackingCard({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const { activeAdsWithoutTemplate: untemplated, adOrdersWithoutAdId, accountsWithErrors } = report.tracking;
  const lines = [
    untemplated.count === 0
      ? { ok: true, text: t("tracking.template_ok") }
      : { ok: false, text: t("tracking.template_missing", { count: untemplated.count, names: untemplated.names.join(", ") }), href: "/apps/meta", action: t("notice.copy_template") },
    adOrdersWithoutAdId === 0 ? { ok: true, text: t("tracking.ad_orders_ok") } : { ok: false, text: t("tracking.ad_orders_missing", { count: adOrdersWithoutAdId }), href: "/apps/meta", action: t("notice.copy_template") },
    accountsWithErrors === 0 ? { ok: true, text: t("tracking.sync_ok") } : { ok: false, text: t("tracking.sync_errors", { count: accountsWithErrors }), href: "/apps/meta", action: t("tracking.open_accounts") },
  ];
  return (
    <Card title={t("tracking.title")} subtitle={t("tracking.subtitle")}>
      <ul className="space-y-2.5">
        {lines.map((line) => (
          <li key={line.text} className="flex items-start gap-2.5 text-sm">
            {line.ok ? <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-tone-success-text" /> : <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-tone-warning-text" />}
            <span className="min-w-0 flex-1 text-foreground" dir="auto">
              {line.text}
              {"href" in line && line.href && (
                <a href={line.href} className="ms-2 font-medium underline underline-offset-2">
                  {line.action}
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Meta's spend in each region beside the orders from that wilaya: the cost per delivered order where it was spent. */
function WilayaTable({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const locale = useLocale();
  const rate = (value: number | null) => (value === null ? <CellEmpty /> : percent(value, locale));
  const name = (id: number | null) => (id === null ? t("report.wilaya_unknown") : wilayaLabel(id, String(id), locale) ?? String(id));
  if (report.wilayas.length === 0) return <EmptyState compact icon={<Megaphone />} title={t("report.no_rows_title")} description={t("report.no_rows_body")} />;
  return (
    <>
      <p className="border-b border-border px-4 py-2.5 text-xs text-muted-foreground">{t("report.wilayas_note")}</p>
      <ul className="divide-y divide-border @3xl:hidden">
        {report.wilayas.map((w) => (
          <li key={w.wilayaId ?? "none"} className="flex items-start gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-foreground">{name(w.wilayaId)}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{t("report.mobile_line", { spend: formatSpend(w.metrics, locale), orders: w.metrics.orders, delivered: w.metrics.delivered })}</span>
            </span>
            <span className="shrink-0 text-sm tabular-nums text-foreground">{w.derived.costPerDelivered === null ? "—" : formatDinars(w.derived.costPerDelivered, locale)}</span>
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto @3xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t("report.levels.wilaya")}</TableHead>
              <TableHead numeric>{t("report.col.spend")}</TableHead>
              <TableHead numeric>{t("report.col.clicks")}</TableHead>
              <TableHead numeric>{t("report.col.orders")}</TableHead>
              <TableHead numeric>{t("report.col.delivered")}</TableHead>
              <TableHead numeric>{t("report.col.delivery_rate")}</TableHead>
              <TableHead numeric>{t("report.col.per_delivered")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.wilayas.map((w) => (
              <TableRow key={w.wilayaId ?? "none"}>
                <TableCell className="w-full max-w-80">
                  <span className="block truncate font-medium text-foreground">{name(w.wilayaId)}</span>
                </TableCell>
                <TableCell numeric>{w.metrics.spendOwn.length === 0 ? <CellEmpty /> : formatSpend(w.metrics, locale)}</TableCell>
                <TableCell numeric>{w.metrics.linkClicks}</TableCell>
                <TableCell numeric>{w.metrics.orders}</TableCell>
                <TableCell numeric>{w.metrics.delivered}</TableCell>
                <TableCell numeric>{rate(w.derived.deliveryRate)}</TableCell>
                <TableCell numeric>{w.derived.costPerDelivered === null ? <CellEmpty /> : formatDinars(w.derived.costPerDelivered, locale)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

const VERDICT_TONES: Record<Exclude<Verdict, "no_spend">, "success" | "critical" | "warning" | "neutral"> = { under: "success", over: "critical", no_orders: "critical", too_early: "neutral", unrated: "warning" };

/** Each product's ads cost per order beside its break-even: the most an order of it can cost in ads without losing money. */
function ProductTable({ products }: { products: ProductRow[] | null | undefined }) {
  const t = useT("ads");
  const locale = useLocale();
  const money = (value: number | null) => (value === null ? <CellEmpty /> : formatDinars(value, locale));
  const rate = (value: number | null) => (value === null ? <CellEmpty /> : percent(value, locale));
  if (products === null) return <EmptyState compact icon={<ShoppingBag />} title={t("products.too_long")} />;
  if (!products || products.length === 0) return <EmptyState compact icon={<ShoppingBag />} title={t("report.no_rows_title")} description={t("report.no_rows_body")} />;
  const name = (row: ProductRow) => (
    <>
      <span className="block truncate font-medium text-foreground"><bdi>{row.name}</bdi></span>
      {row.productId === null && <span className="block text-xs text-muted-foreground">{t("products.deleted")}</span>}
    </>
  );
  const verdict = (row: ProductRow) => {
    const v = verdictOf(row);
    return v === "no_spend" ? null : (
      <Badge tone={VERDICT_TONES[v]} size="sm">
        {t(`products.verdict.${v}`)}
      </Badge>
    );
  };
  return (
    <>
      <p className="border-b border-border px-4 py-2.5 text-xs text-muted-foreground">{t("products.note")}</p>
      <ul className="divide-y divide-border @3xl:hidden">
        {products.map((row) => (
          <li key={row.productId ?? `name:${row.name}`} className="flex items-start gap-3 px-4 py-3">
            <span className="min-w-0 flex-1 text-sm">
              {name(row)}
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {t("products.mobile_line", { cost: row.costPerAdOrder === null ? "—" : formatDinars(row.costPerAdOrder, locale), breakEven: row.breakEven === null ? "—" : formatDinars(row.breakEven, locale) })}
              </span>
            </span>
            <span className="shrink-0">{verdict(row)}</span>
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto @3xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t("products.col.product")}</TableHead>
              <TableHead numeric>{t("products.col.orders")}</TableHead>
              <TableHead numeric>{t("products.col.ad_orders")}</TableHead>
              <TableHead numeric>{t("products.col.spend")}</TableHead>
              <TableHead numeric>{t("products.col.per_ad_order")}</TableHead>
              <TableHead numeric>{t("products.col.break_even")}</TableHead>
              <TableHead>{t("products.col.verdict")}</TableHead>
              <TableHead numeric>{t("products.col.margin")}</TableHead>
              <TableHead numeric>{t("products.col.delivery_rate")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.map((row) => (
              <TableRow key={row.productId ?? `name:${row.name}`}>
                <TableCell className="w-full max-w-80">{name(row)}</TableCell>
                <TableCell numeric>{row.orders}</TableCell>
                <TableCell numeric>{row.adOrders}</TableCell>
                <TableCell numeric>{row.spend === null ? <span className="text-tone-warning-text">—</span> : money(row.spend)}</TableCell>
                <TableCell numeric>{money(row.costPerAdOrder)}</TableCell>
                <TableCell numeric className={row.breakEven !== null && row.breakEven < 0 ? "text-tone-critical-text" : undefined}>{money(row.breakEven)}</TableCell>
                <TableCell>{verdict(row) ?? <CellEmpty />}</TableCell>
                <TableCell numeric>{money(row.marginPerDelivered)}</TableCell>
                <TableCell numeric>{rate(row.deliveryRate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

const STATUSES = new Set(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "WITH_ISSUES", "DISAPPROVED", "PENDING_REVIEW", "IN_PROCESS"]);
const statusKey = (status: string) => (STATUSES.has(status) ? status.toLowerCase() : "other");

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

export default function AdsPageApp() {
  return (
    <RequireAuth>
      <Gated />
    </RequireAuth>
  );
}
