import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Link2, MoreHorizontal, Plus, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, Card, Dialog, DropdownItem, DropdownMenu, DropdownSeparator, Field, Input, Switch, useConfirmDialog } from "@/components/ui";
import { canScope, useIdentity } from "@/features/auth/components/RequireAuth";
import { useLocale, useT } from "@/i18n/react";
import { notify } from "@/lib/notify";
import { relativeTime } from "@/lib/relative-time";
import { formatStoreDay } from "@/lib/store-time";
import { listRates } from "@/features/finance/api";
import { META_URL_TEMPLATE } from "../../../../../cod-shared/marketing/meta/url-template";
import { DEFAULT_BACKFILL_DAYS } from "../../../../../cod-shared/marketing/model";
import { checkAdsConnection, connectAdsToken, followAdAccount, listAdAccounts, listAdsConnections, removeAdsConnection, syncAdAccount, updateAdsConnection } from "../api";
import { accountStatusKey, adsError, expiryState, rateNeed, refusalKey, syncState } from "../model";
import type { AdAccount, AdsConnection } from "../types";

type Sheet = { mode: "new" } | { mode: "replace" | "rename"; connection: AdsConnection };

/**
 * Ads reporting, inside the Meta App: the Meta tokens the merchant pasted,
 * the ad accounts they open, which ones are followed, and the URL
 * parameters every ad needs so its orders can be tied to it.
 */
export function AdsReportingSection({ canManage }: { canManage: boolean }) {
  const t = useT("ads");
  const identity = useIdentity();
  const mayReadRates = canScope(identity, "finance:read");
  const [connections, setConnections] = useState<AdsConnection[] | null>(null);
  const [accounts, setAccounts] = useState<AdAccount[]>([]);
  const [rated, setRated] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);

  async function load() {
    try {
      const [nextConnections, nextAccounts] = await Promise.all([listAdsConnections(), listAdAccounts()]);
      setConnections(nextConnections);
      setAccounts(nextAccounts);
      setFailed(false);
    } catch {
      setFailed(true);
    }
    if (mayReadRates) {
      listRates()
        .then((rates) => setRated([...new Set(rates.map((rate) => rate.currency))]))
        .catch(() => setRated(null));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <Card title={t("section.title")} subtitle={t("section.subtitle")} flush action={canManage && connections !== null ? <Button type="button" size="sm" onClick={() => setSheet({ mode: "new" })}><Plus size={15} aria-hidden="true" />{t("connections.connect")}</Button> : undefined}>
        {failed ? (
          <p role="alert" className="border-t border-border px-4 py-4 text-sm text-destructive">{t("errors.generic")}</p>
        ) : connections === null ? (
          <div role="status" aria-busy="true" className="border-t border-border p-4">
            <div className="h-12 shimmer rounded-lg" />
          </div>
        ) : connections.length === 0 ? (
          <p className="border-t border-border px-4 py-4 text-sm text-muted-foreground">{t("connections.empty")}</p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {connections.map((connection) => (
              <ConnectionRow key={connection.id} connection={connection} accounts={accounts.filter((a) => a.connectionId === connection.id).length} canManage={canManage} onSheet={setSheet} onChanged={() => void load()} />
            ))}
          </ul>
        )}
      </Card>

      {connections !== null && (
        <Card title={t("accounts.title")} subtitle={t("accounts.subtitle", { days: DEFAULT_BACKFILL_DAYS })} flush>
          {accounts.length === 0 ? (
            <p className="border-t border-border px-4 py-4 text-sm text-muted-foreground">{t("accounts.empty")}</p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {accounts.map((account) => (
                <AccountRow key={account.accountId} account={account} rated={rated} canManage={canManage} onChanged={() => void load()} />
              ))}
            </ul>
          )}
        </Card>
      )}

      <TemplateCard />

      {sheet && <TokenSheet sheet={sheet} onClose={() => setSheet(null)} onDone={() => void load()} />}
    </div>
  );
}

function ConnectionRow({ connection, accounts, canManage, onSheet, onChanged }: { connection: AdsConnection; accounts: number; canManage: boolean; onSheet: (sheet: Sheet) => void; onChanged: () => void }) {
  const t = useT("ads");
  const common = useT("common");
  const locale = useLocale();
  const confirm = useConfirmDialog();
  const expiry = expiryState(connection);
  const date = connection.expiresAt ? formatStoreDay(connection.expiresAt.slice(0, 10), locale) : "";
  const type = connection.tokenType === "SYSTEM_USER" || connection.tokenType === "USER" ? connection.tokenType : "unknown";

  async function check() {
    try {
      await checkAdsConnection(connection.id);
      notify.success(t("feedback.checked"));
    } catch (cause) {
      notify.error(adsError(cause, t));
    }
    onChanged();
  }

  async function remove() {
    const ok = await confirm({ title: t("connections.remove_title"), description: t("connections.remove_body"), confirmLabel: t("connections.remove"), tone: "danger" });
    if (!ok) return;
    try {
      await removeAdsConnection(connection.id);
      notify.success(t("feedback.removed"));
    } catch (cause) {
      notify.error(adsError(cause, t));
    }
    onChanged();
  }

  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <KeyRound size={15} aria-hidden="true" className="text-muted-foreground" />
          <span className="font-medium text-foreground">{connection.label}</span>
          <Badge tone={connection.status === "ok" ? "success" : "critical"} size="sm">{t(`connections.status_${connection.status}`)}</Badge>
          <Badge tone="neutral" size="sm">{t(`connections.type_${type}`)}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {[connection.subjectName ? t("connections.for", { name: connection.subjectName }) : null, t("accounts.count", { count: accounts }), t(`connections.expiry_${expiry}`, { date })].filter(Boolean).join(" · ")}
        </p>
        {connection.status === "broken" && connection.errorMessage && <p className="text-sm text-destructive" dir="auto">{connection.errorMessage}</p>}
        {(expiry === "soon" || expiry === "later") && connection.tokenType === "USER" && <p className="text-xs text-muted-foreground">{t("connections.personal_hint")}</p>}
      </div>
      {canManage && (
        <DropdownMenu trigger={<MoreHorizontal size={16} aria-hidden="true" />} triggerLabel={`${common("table.actions")}: ${connection.label}`} align="end">
          <DropdownItem onClick={() => void check()}>{t("connections.check")}</DropdownItem>
          <DropdownItem onClick={() => onSheet({ mode: "replace", connection })}>{t("connections.replace")}</DropdownItem>
          <DropdownItem onClick={() => onSheet({ mode: "rename", connection })}>{t("connections.rename")}</DropdownItem>
          <DropdownSeparator />
          <DropdownItem danger onClick={() => void remove()}>{t("connections.remove")}</DropdownItem>
        </DropdownMenu>
      )}
    </li>
  );
}

function AccountRow({ account, rated, canManage, onChanged }: { account: AdAccount; rated: string[] | null; canManage: boolean; onChanged: () => void }) {
  const t = useT("ads");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const state = syncState(account);
  const need = account.followed ? rateNeed(account.currency, rated) : "none";

  async function follow(next: boolean) {
    setBusy(true);
    try {
      await followAdAccount(account.accountId, next);
      notify.success(t(next ? "feedback.followed" : "feedback.unfollowed", { name: account.name }));
    } catch (cause) {
      notify.error(adsError(cause, t));
    } finally {
      setBusy(false);
    }
    onChanged();
  }

  async function sync() {
    setBusy(true);
    try {
      await syncAdAccount(account.accountId);
      notify.success(t("feedback.sync_started"));
    } catch (cause) {
      notify.error(adsError(cause, t));
    } finally {
      setBusy(false);
    }
    onChanged();
  }

  const stateText =
    state === "up_to_date"
      ? t("state.up_to_date", { time: relativeTime(account.recentSyncedAt!, locale) })
      : state === "reading_history"
        ? t("state.reading_history", { date: formatStoreDay(account.backfilledFrom ?? account.backfillFrom!, locale) })
        : state === "waiting"
          ? t(account.errorKind === "transient" ? "state.no_answer" : "state.waiting", { time: relativeTime(account.retryAfter!, locale) })
          : t(`state.${state}`);

  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground" dir="auto">{account.name}</span>
          <span className="text-xs tabular-nums text-muted-foreground" dir="ltr">{account.accountId}</span>
          <Badge tone="neutral" size="sm">{account.currency}</Badge>
          {account.accountStatus !== 1 && account.accountStatus !== null && <Badge tone="warning" size="sm">{t(accountStatusKey(account.accountStatus))}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          {stateText} · {t("accounts.time_zone", { zone: account.timezoneName })}
        </p>
        {state === "refused" && (
          <p className="text-sm text-destructive" dir="auto">
            {t(refusalKey(account.errorKind), { message: account.errorMessage ?? "" })}
          </p>
        )}
        {need !== "none" && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {t(`rate.${need}`, { currency: account.currency })} {need === "set_rate" && <a className="font-medium underline underline-offset-2" href="/finance/costs">{t("rate.open")}</a>}
          </p>
        )}
      </div>
      {canManage && (
        <div className="flex shrink-0 flex-col-reverse items-end gap-2 sm:flex-row sm:items-center">
          {account.followed && (
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void sync()}>
              <RefreshCw size={14} aria-hidden="true" />
              {t("accounts.sync_now")}
            </Button>
          )}
          <Switch checked={account.followed} disabled={busy || (!account.followed && !account.connectionId)} onChange={(next) => void follow(next)} aria-label={t("accounts.follow", { name: account.name })} />
        </div>
      )}
    </li>
  );
}

function TokenSheet({ sheet, onClose, onDone }: { sheet: Sheet; onClose: () => void; onDone: () => void }) {
  const t = useT("ads");
  const common = useT("common");
  const [label, setLabel] = useState(sheet.mode === "new" ? "" : sheet.connection.label);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsToken = sheet.mode !== "rename";
  const needsLabel = sheet.mode !== "replace";
  const ready = (!needsToken || token.trim().length > 0) && (!needsLabel || label.trim().length > 0);

  async function save() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      if (sheet.mode === "new") {
        const result = await connectAdsToken(label.trim(), token.trim());
        notify.success(t("feedback.connected", { count: result.accounts.filter((a) => a.connectionId === result.connection.id).length }));
      } else if (sheet.mode === "replace") {
        await updateAdsConnection(sheet.connection.id, { token: token.trim() });
        notify.success(t("feedback.replaced"));
      } else {
        await updateAdsConnection(sheet.connection.id, { label: label.trim() });
        notify.success(t("feedback.renamed"));
      }
      onDone();
      onClose();
    } catch (cause) {
      setError(adsError(cause, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      placement="end"
      title={t(`sheet.title_${sheet.mode}`)}
      icon={<KeyRound size={17} aria-hidden="true" />}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            {common("cancel")}
          </Button>
          <Button type="button" disabled={busy || !ready} onClick={() => void save()}>
            <Check size={15} aria-hidden="true" />
            {busy ? t("sheet.checking") : t(sheet.mode === "new" ? "sheet.save" : `sheet.save_${sheet.mode}`)}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {error && (
          <Alert tone="critical" role="alert">
            {error}
          </Alert>
        )}
        {needsLabel && (
          <Field label={t("sheet.label")} hint={t("sheet.label_hint")}>
            <Input value={label} maxLength={80} onChange={(event) => setLabel(event.currentTarget.value)} placeholder={t("sheet.label_placeholder")} autoFocus={sheet.mode !== "replace"} />
          </Field>
        )}
        {needsToken && (
          <Field label={t("sheet.token")} hint={t("sheet.token_hint")}>
            <Input type="password" value={token} onChange={(event) => setToken(event.currentTarget.value)} dir="ltr" autoComplete="off" spellCheck={false} autoFocus={sheet.mode === "replace"} />
          </Field>
        )}
        {needsToken && (
          <section aria-labelledby="ads-token-how" className="rounded-lg border border-border bg-muted/40 p-3">
            <h3 id="ads-token-how" className="text-sm font-semibold text-foreground">{t("sheet.how_title")}</h3>
            <ol className="mt-2 list-decimal space-y-1 ps-5 text-sm text-muted-foreground">
              {["how_1", "how_2", "how_3", "how_4"].map((key) => (
                <li key={key}>{t(`sheet.${key}`)}</li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </Dialog>
  );
}

function TemplateCard() {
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
    <Card title={t("template.title")} subtitle={t("template.body")}>
      <div className="flex flex-wrap items-start gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-foreground" dir="ltr">
          <Link2 size={13} aria-hidden="true" className="me-1 inline text-muted-foreground" />
          {META_URL_TEMPLATE}
        </code>
        <Button type="button" variant="secondary" size="sm" onClick={() => void copy()}>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? t("template.copied") : t("template.copy")}
        </Button>
      </div>
    </Card>
  );
}
