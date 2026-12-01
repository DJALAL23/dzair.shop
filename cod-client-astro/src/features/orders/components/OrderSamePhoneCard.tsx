import { PhoneCall } from "lucide-react";
import { Badge, Card } from "@/components/ui";
import { useLocale, useT } from "@/i18n/react";
import { formatMoney, placedApart, samePhoneSummary } from "@/features/orders/model";
import type { OrderDetail, PhoneTwin } from "@/features/orders/types";

const numberLocale = (locale: string) => (locale === "ar" ? "ar-DZ" : locale);

/** Whether the card belongs on top: another order of this phone is still open. */
export function samePhoneNeedsAttention(order: Pick<OrderDetail, "status" | "samePhoneOrders">): boolean {
  return order.status !== "cancelled" && samePhoneSummary(order.samePhoneOrders ?? []).open > 0;
}

/**
 * The other orders of this order's phone from the 24 hours around it: when
 * each was placed beside this one, what it sells, where it stands, and which
 * have a product in common. The confirmation call decides; the card says
 * what to decide.
 */
export function OrderSamePhoneCard({ order }: { order: Pick<OrderDetail, "createdAt" | "status" | "samePhoneOrders"> }) {
  const t = useT("orders");
  const locale = useLocale();
  const twins = order.samePhoneOrders ?? [];
  if (twins.length === 0) return null;
  const { open, sameProduct } = samePhoneSummary(twins);
  const lead = order.status === "cancelled" ? null : open === 0 ? t("same_phone.lead_closed") : sameProduct > 0 ? t("same_phone.lead_same_product") : t("same_phone.lead_another_product");

  return (
    <Card title={t("same_phone.title")} help={t("same_phone.help")}>
      {lead && (
        <p className={`mb-3 flex items-start gap-2 text-sm ${open > 0 ? "text-[var(--tone-attention-text)]" : "text-muted-foreground"}`}>
          <PhoneCall size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
          {lead}
        </p>
      )}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {twins.map((twin) => (
          <Twin key={twin.id} twin={twin} placedAt={order.createdAt} locale={locale} />
        ))}
      </ul>
    </Card>
  );
}

function Twin({ twin, placedAt, locale }: { twin: PhoneTwin; placedAt: string; locale: ReturnType<typeof useLocale> }) {
  const t = useT("orders");
  const apart = placedApart(placedAt, twin.createdAt);
  const gap = new Intl.NumberFormat(numberLocale(locale), { style: "unit", unit: apart.unit, unitDisplay: "long" }).format(apart.amount);
  const when = apart.amount === 0 ? t("same_phone.same_time") : t(apart.after ? "same_phone.after" : "same_phone.before", { gap });
  const clock = new Date(twin.createdAt).toLocaleString(numberLocale(locale), { dateStyle: "medium", timeStyle: "short" });
  const cancelled = twin.status === "cancelled";
  return (
    <li className={`flex flex-col gap-1 px-3 py-2.5 text-sm ${cancelled ? "text-muted-foreground" : ""}`}>
      <div className="flex min-w-0 items-center gap-2">
        <a href={`/orders/${twin.id}`} className={`font-medium underline-offset-2 hover:underline ${cancelled ? "text-muted-foreground line-through" : "text-foreground"}`}>
          {twin.orderNumber}
        </a>
        {twin.sharesProduct && !cancelled && (
          <Badge tone="attention" size="sm">
            {t("same_phone.same_product")}
          </Badge>
        )}
        <Badge tone={cancelled ? "neutral" : "info"} size="sm" className="ms-auto">
          {t(`status.${twin.status}`)}
        </Badge>
      </div>
      <div className="flex min-w-0 items-baseline justify-between gap-3 text-xs text-muted-foreground">
        <time dateTime={twin.createdAt} title={clock} className="shrink-0">
          {when}
        </time>
        <span className="shrink-0 tabular-nums">{formatMoney(twin.total, locale)}</span>
      </div>
      {twin.products.length > 0 && (
        <p className="truncate text-xs text-muted-foreground" title={twin.products.join(", ")}>
          <bdi>{twin.products.join(locale === "ar" ? "، " : ", ")}</bdi>
        </p>
      )}
    </li>
  );
}
