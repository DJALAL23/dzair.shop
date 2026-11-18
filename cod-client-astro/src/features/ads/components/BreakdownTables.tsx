import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown, Film, Image as ImageIcon, Info, LayoutGrid, Megaphone, Type } from "lucide-react";
import { CellEmpty, EmptyState, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs } from "@/components/ui";
import { useLocale, useT } from "@/i18n/react";
import { formatDinars } from "@/features/finance/model";
import { clickRate, oneLine, perUnit, readableName, splitCoverage, spendShare } from "../report-model";
import type { AdsReport, CreativeKind, CreativeRow, CreativesPart, Placement, ReportPart } from "../types";
import { formatSpend, Head, MiniStats, numberLocale, percent } from "./table-parts";

type Locale = ReturnType<typeof useLocale>;

/** A note above a table: what its numbers are, in one line. */
function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 border-b border-border px-4 py-2.5 text-xs text-muted-foreground">
      <Info size={13} aria-hidden="true" className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** A row's part of the spend: the number, with a bar to compare rows at a glance. */
function Share({ share, locale }: { share: number | null; locale: Locale }) {
  if (share === null) return <CellEmpty />;
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span aria-hidden="true" className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-muted @5xl:block">
        <span className="block h-full rounded-full bg-foreground/50" style={{ width: `${Math.max(share * 100, share > 0 ? 3 : 0)}%` }} />
      </span>
      <span className="tabular-nums">{percent(share, locale)}</span>
    </span>
  );
}

/**
 * Meta's spend where it showed the ads, beside the orders whose click came
 * from there (the link's `{{placement}}`): the cost per order and per
 * delivered order of each place.
 */
export function PlacementTable({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const locale = useLocale();
  const rows = report.placements ?? [];
  const money = (value: number | null) => (value === null ? <CellEmpty /> : formatDinars(value, locale));
  const spend = (row: ReportPart) => (row.metrics.spendOwn.length === 0 ? <CellEmpty /> : formatSpend(row.metrics, locale));
  const total = rows.reduce((sum, row) => sum + row.metrics.spendDzd, 0);
  const name = (placement: Placement | null) => (placement === null ? t("placements.unknown") : t(`placements.names.${placement}`));
  if (rows.length === 0) return <EmptyState compact icon={<LayoutGrid />} title={t("table.no_rows_title")} description={t("placements.empty")} />;
  return (
    <>
      <Note>{t("placements.note")}</Note>
      <ul className="divide-y divide-border @3xl:hidden">
        {rows.map((row) => (
          <li key={row.placement ?? "none"} className="px-4 py-3.5">
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className={`truncate font-medium ${row.placement === null ? "text-muted-foreground" : "text-foreground"}`}>{name(row.placement)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                <Share share={spendShare(row, total)} locale={locale} />
              </span>
            </span>
            <MiniStats
              items={[
                { label: t("table.col.spend"), value: spend(row) },
                { label: t("table.col.orders"), value: row.metrics.orders.toLocaleString(numberLocale(locale)) },
                { label: t("table.col.cost_per_order"), value: money(row.derived.costPerOrder) },
              ]}
            />
          </li>
        ))}
      </ul>
      <div className="relative hidden overflow-x-auto @3xl:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Head label={t("placements.col")} tip={t("placements.tip")} numeric={false} />
              <Head label={t("table.col.spend")} tip={t("table.tip.spend")} />
              <Head label={t("placements.share")} tip={t("placements.share_tip")} />
              <Head label={t("table.col.link_clicks")} tip={t("table.tip.link_clicks")} />
              <Head label={t("table.col.orders")} tip={t("placements.orders_tip")} />
              <Head label={t("table.col.cost_per_order")} tip={t("table.tip.cost_per_order")} />
              <Head label={t("table.col.delivered")} tip={t("table.tip.delivered")} />
              <Head label={t("table.col.cost_per_delivered")} tip={t("table.tip.cost_per_delivered")} />
              <Head label={t("placements.meta_purchases")} tip={t("placements.meta_purchases_tip")} />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.placement ?? "none"}>
                <TableCell className="w-full max-w-72">
                  <span className={`block truncate font-medium ${row.placement === null ? "text-muted-foreground" : "text-foreground"}`} title={row.placement === null ? t("placements.unknown_tip") : undefined}>
                    {name(row.placement)}
                  </span>
                </TableCell>
                <TableCell numeric>{spend(row)}</TableCell>
                <TableCell numeric>
                  <Share share={spendShare(row, total)} locale={locale} />
                </TableCell>
                <TableCell numeric>{row.metrics.linkClicks.toLocaleString(numberLocale(locale))}</TableCell>
                <TableCell numeric>{row.metrics.orders.toLocaleString(numberLocale(locale))}</TableCell>
                <TableCell numeric>{money(row.derived.costPerOrder)}</TableCell>
                <TableCell numeric>{row.metrics.delivered.toLocaleString(numberLocale(locale))}</TableCell>
                <TableCell numeric>{money(row.derived.costPerDelivered)}</TableCell>
                <TableCell numeric>{row.placement === null ? <CellEmpty /> : row.metrics.metaPurchases.toLocaleString(numberLocale(locale))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

const KIND_ICON = { video: Film, image: ImageIcon, title: Type, body: Type } as const;

function CreativeThumb({ row }: { row: CreativeRow }) {
  const [broken, setBroken] = useState(false);
  const Icon = KIND_ICON[row.kind];
  if (row.kind === "title" || row.kind === "body") return null;
  return row.thumbnailUrl && !broken ? (
    <img src={row.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-10 shrink-0 rounded-md border border-border object-cover" />
  ) : (
    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-muted text-muted-foreground">
      <Icon size={15} />
    </span>
  );
}

/** A row's words: a text on two lines at most, a video's or image's name on one, then the ads that showed it. */
function CreativeName({ row }: { row: CreativeRow }) {
  const t = useT("ads");
  const fallback = row.kind === "video" ? t("creatives.unnamed_video") : t("creatives.unnamed_image");
  return (
    <span className="block min-w-0">
      {row.text ? (
        <span dir="auto" className="line-clamp-2 font-medium leading-snug text-foreground ltr:text-left rtl:text-right">
          {oneLine(row.text)}
        </span>
      ) : (
        <span dir="auto" className="block truncate font-medium text-foreground ltr:text-left rtl:text-right" title={row.name ?? undefined}>
          {row.name ? readableName(row.name) : fallback}
        </span>
      )}
      <span className="mt-0.5 block text-xs text-muted-foreground">{t("creatives.in_ads", { count: row.ads })}</span>
    </span>
  );
}

/**
 * What opens under a row: a text in full, as the ad shows it, and every ad
 * that showed this video, image or text with Meta's split of it in that ad.
 */
function CreativeDetail({ row, locale }: { row: CreativeRow; locale: Locale }) {
  const t = useT("ads");
  const count = (value: number) => value.toLocaleString(numberLocale(locale));
  const spend = (part: ReportPart) => (part.metrics.spendOwn.length === 0 ? <CellEmpty /> : formatSpend(part.metrics, locale));
  return (
    <div className={`grid gap-5 ${row.text ? "@4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" : ""}`}>
      {row.text && (
        <section className="min-w-0">
          <h4 className="mb-2 text-xs font-semibold text-muted-foreground">{t("creatives.full_text")}</h4>
          <p dir="auto" className="max-h-72 overflow-y-auto whitespace-pre-line rounded-lg border border-border bg-card p-3 text-sm leading-relaxed text-foreground">
            {row.text}
          </p>
        </section>
      )}
      <section className="min-w-0">
        <h4 className="text-xs font-semibold text-muted-foreground">{t("creatives.in_ads_title", { count: row.ads })}</h4>
        <p className="mb-2 mt-0.5 text-xs text-muted-foreground">{t("creatives.in_ads_note")}</p>
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card @xl:hidden">
          {row.inAds.map((ad) => (
            <li key={ad.id} className="px-3 py-2.5">
              <span dir="auto" className="block truncate text-sm font-medium text-foreground ltr:text-left rtl:text-right" title={ad.name}>
                {ad.name}
              </span>
              <MiniStats
                items={[
                  { label: t("table.col.spend"), value: spend(ad) },
                  { label: t("table.col.link_clicks"), value: count(ad.metrics.linkClicks) },
                  { label: t("creatives.col.meta_purchases"), value: count(ad.metrics.metaPurchases) },
                ]}
              />
            </li>
          ))}
        </ul>
        <div className="hidden overflow-hidden rounded-lg border border-border bg-card text-sm @xl:block">
          <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(4.5rem,auto))] gap-x-4 border-b border-border px-3 py-2 text-xs text-muted-foreground">
            <span>{t("table.name.ad")}</span>
            <span className="text-end">{t("table.col.spend")}</span>
            <span className="text-end">{t("table.col.link_clicks")}</span>
            <span className="text-end">{t("creatives.col.meta_purchases")}</span>
          </div>
          <ul className="divide-y divide-border">
            {row.inAds.map((ad) => (
              <li key={ad.id} className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(4.5rem,auto))] items-center gap-x-4 px-3 py-2">
                <span dir="auto" className="truncate font-medium text-foreground ltr:text-left rtl:text-right" title={ad.name}>
                  {ad.name}
                </span>
                <span className="text-end tabular-nums whitespace-nowrap">{spend(ad)}</span>
                <span className="text-end tabular-nums">{count(ad.metrics.linkClicks)}</span>
                <span className="text-end tabular-nums">{count(ad.metrics.metaPurchases)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

const CREATIVE_KINDS = ["media", "titles", "bodies"] as const;

/**
 * Meta's split of the spend by the video or image, headline or primary text
 * it showed. Meta's count only: a real order cannot be tied to one video of
 * an ad that shows several, so the table compares what Meta measures (the
 * hook, the clicks, its purchases) and says so. A row opens on the full text
 * and the ads that showed it.
 */
export function CreativeTable({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const locale = useLocale();
  const [kind, setKind] = useState<CreativeKind>("media");
  const [opened, setOpened] = useState<string | null>(null);
  const parts = report.creatives;
  const part: CreativesPart = parts?.[kind] ?? { rows: [], splitDzd: 0, totalDzd: 0 };
  const coverage = splitCoverage(part);
  const media = kind === "media";
  const count = (value: number) => value.toLocaleString(numberLocale(locale));
  const rate = (value: number | null, digits = 0) => (value === null ? <CellEmpty /> : percent(value, locale, digits));
  const money = (value: number | null) => (value === null ? <CellEmpty /> : formatDinars(value, locale));
  const spend = (row: ReportPart) => (row.metrics.spendOwn.length === 0 ? <CellEmpty /> : formatSpend(row.metrics, locale));
  const costPerMeta = (row: ReportPart) => (row.metrics.metaPurchases > 0 ? money(perUnit(row.derived.spend, row.metrics.metaPurchases)) : <CellEmpty />);
  const isVideo = (row: CreativeRow) => row.kind === "video";
  const kinds = CREATIVE_KINDS.map((key) => ({ key, label: t(`creatives.kinds.${key}`), count: parts?.[key]?.rows.length }));
  const choose = (next: CreativeKind) => {
    setKind(next);
    setOpened(null);
  };
  const toggle = (key: string) => setOpened((current) => (current === key ? null : key));
  const columns = media ? 9 : 8;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-3 py-2">
        <div className="hidden min-w-0 @3xl:block">
          <Tabs<CreativeKind> label={t("creatives.kind_label")} value={kind} onChange={choose} items={kinds} />
        </div>
        <Select size="sm" wrapperClassName="w-full @3xl:hidden" aria-label={t("creatives.kind_label")} prefix={<span className="text-muted-foreground">{t("creatives.kind_label")}</span>} value={kind} onChange={(event) => choose(event.currentTarget.value as CreativeKind)}>
          {kinds.map(({ key, label, count: n }) => (
            <option key={key} value={key}>
              {n === undefined ? label : `${label} · ${n}`}
            </option>
          ))}
        </Select>
        {coverage && (
          <span className={`text-xs ${coverage.whole ? "text-muted-foreground" : "text-tone-warning-text"}`}>
            {t(coverage.whole ? "creatives.coverage" : "creatives.coverage_part", { share: percent(coverage.share, locale) })}
          </span>
        )}
      </div>
      <Note>{t("creatives.meta_only")}</Note>
      {part.rows.length === 0 ? (
        <EmptyState compact icon={<Megaphone />} title={t("creatives.empty_title")} description={t("creatives.empty_body")} />
      ) : (
        <>
          <ul className="divide-y divide-border @4xl:hidden">
            {part.rows.map((row) => {
              const open = opened === row.key;
              return (
                <li key={row.key}>
                  <button type="button" aria-expanded={open} onClick={() => toggle(row.key)} className="flex w-full items-start gap-3 px-4 py-3.5 text-start text-sm transition-colors active:bg-subtle">
                    <CreativeThumb row={row} />
                    <span className="min-w-0 flex-1">
                      <CreativeName row={row} />
                      <MiniStats
                        items={[
                          { label: t("table.col.spend"), value: spend(row) },
                          media && isVideo(row) ? { label: t("creatives.col.hook"), value: rate(row.derived.hookRate) } : { label: t("creatives.col.ctr"), value: rate(clickRate(row.metrics), 1) },
                          { label: t("creatives.col.meta_purchases"), value: count(row.metrics.metaPurchases) },
                        ]}
                      />
                    </span>
                    <ChevronDown size={16} aria-hidden="true" className={`mt-0.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
                  </button>
                  {open && (
                    <div className="border-t border-border bg-subtle/60 px-4 py-4">
                      <CreativeDetail row={row} locale={locale} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="relative hidden overflow-x-auto @4xl:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t(`creatives.col.${kind}`)}</TableHead>
                  <Head label={t("table.col.spend")} tip={t("creatives.tip.spend")} />
                  <Head label={t("placements.share")} tip={t("creatives.tip.share")} />
                  {media && <Head label={t("creatives.col.hook")} tip={t("creatives.tip.hook")} />}
                  <Head label={t("table.col.link_clicks")} tip={t("table.tip.link_clicks")} />
                  <Head label={t("creatives.col.ctr")} tip={t("creatives.tip.ctr")} />
                  <Head label={t("creatives.col.meta_purchases")} tip={t("creatives.tip.meta_purchases")} />
                  <Head label={t("creatives.col.cost_per_meta")} tip={t("creatives.tip.cost_per_meta")} />
                  <TableHead className="w-px">
                    <span className="sr-only">{t("creatives.details")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {part.rows.map((row) => {
                  const open = opened === row.key;
                  return (
                    <Fragment key={row.key}>
                      <TableRow onClick={() => toggle(row.key)} className={`cursor-pointer ${open ? "bg-subtle" : ""}`}>
                        <TableCell className="w-full max-w-96">
                          <div className="flex items-center gap-3">
                            <CreativeThumb row={row} />
                            <div className="grid min-w-0 max-w-72 flex-1 grid-cols-[minmax(0,1fr)]">
                              <CreativeName row={row} />
                            </div>
                          </div>
                        </TableCell>
                        <TableCell numeric>{spend(row)}</TableCell>
                        <TableCell numeric>
                          <Share share={spendShare(row, part.splitDzd)} locale={locale} />
                        </TableCell>
                        {media && <TableCell numeric>{isVideo(row) ? rate(row.derived.hookRate) : <CellEmpty />}</TableCell>}
                        <TableCell numeric>{count(row.metrics.linkClicks)}</TableCell>
                        <TableCell numeric>{rate(clickRate(row.metrics), 1)}</TableCell>
                        <TableCell numeric>{count(row.metrics.metaPurchases)}</TableCell>
                        <TableCell numeric>{costPerMeta(row)}</TableCell>
                        <TableCell className="w-px">
                          <button
                            type="button"
                            aria-expanded={open}
                            aria-label={t("creatives.details")}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggle(row.key);
                            }}
                            className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                          >
                            <ChevronDown size={15} aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`} />
                          </button>
                        </TableCell>
                      </TableRow>
                      {open && (
                        <TableRow className="bg-subtle/60 hover:bg-subtle/60">
                          <TableCell colSpan={columns} className="h-auto whitespace-normal px-4 py-4">
                            <CreativeDetail row={row} locale={locale} />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}
