import type { ReactNode } from "react";
import { InfoTip, TableHead } from "@/components/ui";
import { formatDinars } from "@/features/finance/model";
import type { Locale } from "@/i18n/config";
import { spendParts } from "../report-model";

/** A column's header: its name, and what it means behind an ⓘ. */
export function Head({ label, tip, numeric = true }: { label: string; tip: string; numeric?: boolean }) {
  return (
    <TableHead numeric={numeric} wrap className={numeric ? "min-w-24 max-w-32" : undefined}>
      <span className={`inline-flex items-end gap-1 ${numeric ? "justify-end" : ""}`}>
        <span className="leading-tight">{label}</span>
        <InfoTip label={label}>{tip}</InfoTip>
      </span>
    </TableHead>
  );
}

/** Three labelled numbers under a row's name, on a phone. */
export function MiniStats({ items }: { items: { label: string; value: ReactNode }[] }) {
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

export const numberLocale = (locale: string) => (locale === "ar" ? "ar-DZ" : locale);

/** "1,784 DA + 12.40 USD": dinars, then each currency left without a rate, in its own money. */
export function formatSpend(metrics: { spendDzd: number; unratedSpend: { currency: string; amount: number }[] }, locale: Locale): string {
  const { dinars, foreign } = spendParts(metrics);
  const own = foreign.map((m) => formatForeign(m, locale));
  const text = [dinars !== null ? formatDinars(dinars, locale) : null, ...own].filter(Boolean).join(" + ");
  // One left-to-right unit, so an Arabic sentence or cell never reorders "1,784 DA + 9.50 USD".
  return own.length > 0 ? `⁦${text}⁩` : text;
}

export const formatForeign = (m: { currency: string; amount: number }, locale: string) =>
  `${new Intl.NumberFormat(numberLocale(locale), { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(m.amount)} ${m.currency}`;

export const percent = (value: number, locale: string, digits = 0) => new Intl.NumberFormat(numberLocale(locale), { style: "percent", maximumFractionDigits: digits }).format(value);
