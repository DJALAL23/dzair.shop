import { AlertTriangle, CheckCircle2, EyeOff } from "lucide-react";
import { Card } from "@/components/ui";
import { useLocale, useT } from "@/i18n/react";
import type { OrderDetail } from "@/features/orders/types";

const numberLocale = (locale: string) => (locale === "ar" ? "ar-DZ" : locale);

/**
 * What Meta was told about this order's purchase, in one line: accepted (and
 * when, at which stage), refused (with Meta's reason), or held back because
 * it repeats an earlier order, which it links to. Shown only when there is
 * something to say.
 */
export function OrderMetaCard({ order }: { order: Pick<OrderDetail, "metaPurchase"> }) {
  const t = useT("orders");
  if (!order.metaPurchase) return null;
  return (
    <Card title={t("meta_purchase.title")} help={t("meta_purchase.help")}>
      <OrderMetaStatus order={order} />
    </Card>
  );
}

/** The same line, to sit inside another card: the order's source. */
export function OrderMetaStatus({ order }: { order: Pick<OrderDetail, "metaPurchase"> }) {
  const t = useT("orders");
  const locale = useLocale();
  const meta = order.metaPurchase;
  if (!meta) return null;
  const when = meta.at ? new Date(meta.at).toLocaleString(numberLocale(locale), { dateStyle: "medium", timeStyle: "short" }) : null;
  const stage = meta.stage ? t(`meta_purchase.stage.${meta.stage === "confirmed" || meta.stage === "delivered" ? meta.stage : "checkout"}`) : null;
  return (
    <>
      {meta.state === "sent" ? (
        <p className="flex items-start gap-2 text-sm text-foreground">
          <CheckCircle2 size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-tone-success-text" />
          <span>
            {t("meta_purchase.sent")}
            <span className="block text-xs text-muted-foreground">{[stage, when].filter(Boolean).join(" · ")}</span>
          </span>
        </p>
      ) : meta.state === "held_back" ? (
        <p className="flex items-start gap-2 text-sm text-foreground">
          <EyeOff size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground" />
          <span>
            {t("meta_purchase.held")}
            {meta.repeatOf && (
              <span className="block text-xs text-muted-foreground">
                {t("meta_purchase.held_of")}{" "}
                {meta.repeatOf.id ? (
                  <a href={`/orders/${meta.repeatOf.id}`} className="font-medium text-foreground underline-offset-2 hover:underline">
                    {meta.repeatOf.orderNumber}
                  </a>
                ) : (
                  meta.repeatOf.orderNumber
                )}
              </span>
            )}
          </span>
        </p>
      ) : (
        <p className="flex items-start gap-2 text-sm text-foreground">
          <AlertTriangle size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-tone-warning-text" />
          <span>
            {t("meta_purchase.failed")}
            <span className="block text-xs text-muted-foreground">{[meta.error, when].filter(Boolean).join(" · ")}</span>
          </span>
        </p>
      )}
    </>
  );
}
