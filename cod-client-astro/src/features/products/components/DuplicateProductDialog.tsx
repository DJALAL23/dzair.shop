import { useState, type FormEvent } from "react";
import { Copy, EyeOff, Hash, Package, Star } from "lucide-react";
import { Alert, Button, Dialog, Field, Input } from "@/components/ui";
import { useT } from "@/i18n/react";
import { notify } from "@/lib/notify";
import { duplicateProduct } from "@/features/products/api";
import { productErrorMessage } from "@/features/products/model";

/** The longest product name the server takes. */
const NAME_MAX = 255;

/**
 * Start a new product from this one. The copy is a draft with no stock and
 * its own handle and SKUs (the server's rules, said here before it is made);
 * once made, the merchant lands on it to finish it.
 */
export function DuplicateProductDialog({ product, onClose }: { product: { id: string; name: string }; onClose: () => void }) {
  const t = useT("products");
  const common = useT("common");
  const [name, setName] = useState(() => t("duplicate.default_name", { name: product.name }).slice(0, NAME_MAX));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = name.trim().length > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const copy = await duplicateProduct(product.id, name.trim());
      notify.flashSuccess(t("duplicate.done"));
      window.location.assign(`/products/${encodeURIComponent(copy.id)}/edit`);
    } catch (cause) {
      setError(productErrorMessage(cause, t) || t("duplicate.error"));
      setBusy(false);
    }
  }

  const facts = [
    { icon: EyeOff, text: t("duplicate.draft") },
    { icon: Package, text: t("duplicate.stock") },
    { icon: Hash, text: t("duplicate.sku") },
    { icon: Star, text: t("duplicate.not_copied") },
  ];

  return (
    <Dialog
      title={t("duplicate.title", { name: product.name })}
      description={t("duplicate.description")}
      icon={<Copy size={18} aria-hidden="true" />}
      onClose={onClose}
      preventClose={busy}
      footer={
        <div className="flex gap-3">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={busy}>
            {common("cancel")}
          </Button>
          <Button type="submit" form="duplicate-product" className="flex-1" disabled={!valid || busy}>
            {busy ? t("duplicate.busy") : t("duplicate.submit")}
          </Button>
        </div>
      }
    >
      <form id="duplicate-product" onSubmit={(event) => void submit(event)} className="space-y-4">
        <Field label={t("duplicate.name_label")}>
          <Input value={name} maxLength={NAME_MAX} autoFocus dir="auto" onChange={(event) => setName(event.currentTarget.value)} />
        </Field>
        <ul className="space-y-2.5 text-sm text-muted-foreground">
          {facts.map(({ icon: Icon, text }) => (
            <li key={text} className="flex gap-2.5">
              <Icon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        {error && (
          <Alert role="alert" tone="critical">
            {error}
          </Alert>
        )}
      </form>
    </Dialog>
  );
}
