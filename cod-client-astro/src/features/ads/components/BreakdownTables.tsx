import { useState, type ReactNode } from "react";
import { Film, Image as ImageIcon, Info, LayoutGrid, Megaphone, Type } from "lucide-react";
import { CellEmpty, EmptyState, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs } from "@/components/ui";
import { useLocale, useT } from "@/i18n/react";
import { formatDinars } from "@/features/finance/model";
import { clickRate, perUnit, splitCoverage, spendShare } from "../report-model";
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

function CreativeName({ row }: { row: CreativeRow }) {
  const t = useT("ads");
  const words = row.text ?? row.name;
  const fallback = row.kind === "video" ? t("creatives.unnamed_video") : t("creatives.unnamed_image");
  return (
    <div className="min-w-0">
      <span className={`block font-medium text-foreground ${row.text ? "line-clamp-2 whitespace-pre-line" : "truncate"}`} title={words ?? undefined}>
        <bdi>{words ?? fallback}</bdi>
      </span>
      <span className="mt-0.5 block text-xs text-muted-foreground">{t("creatives.in_ads", { count: row.ads })}</span>
    </div>
  );
}

/**
 * Meta's split of the spend by the video or image, headline or primary text
 * it showed. Meta's count only: a real order cannot be tied to one video of
 * an ad that shows several, so the table compares what Meta measures (the
 * hook, the clicks, its purchases) and says so.
 */
export function CreativeTable({ report }: { report: AdsReport }) {
  const t = useT("ads");
  const locale = useLocale();
  const [kind, setKind] = useState<CreativeKind>("media");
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

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <Tabs<CreativeKind>
          label={t("creatives.kind_label")}
          value={kind}
          onChange={setKind}
          items={(["media", "titles", "bodies"] as const).map((key) => ({ key, label: t(`creatives.kinds.${key}`), count: parts?.[key]?.rows.length }))}
        />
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
          <ul className="divide-y divide-border @3xl:hidden">
            {part.rows.map((row) => (
              <li key={row.key} className="flex items-start gap-3 px-4 py-3.5 text-sm">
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
              </li>
            ))}
          </ul>
          <div className="relative hidden overflow-x-auto @3xl:block">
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
                </TableRow>
              </TableHeader>
              <TableBody>
                {part.rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="w-full max-w-96">
                      <div className="flex items-center gap-3">
                        <CreativeThumb row={row} />
                        <div className="min-w-0 max-w-72">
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
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}
