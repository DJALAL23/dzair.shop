import { useEffect, useState } from "react";
import { BarChart3, Radio } from "lucide-react";
import { Card, Tabs } from "@/components/ui";
import { useT } from "@/i18n/react";
import { listEventConsumers } from "@/features/events/api";
import { ConsumerRow } from "@/features/events/components/ConsumerRow";
import type { EventConsumer } from "@/features/events/types";
import { MetaSetupSection } from "@/features/apps/meta/MetaSetupSection";
import { AdsReportingSection } from "@/features/ads/components/AdsReportingSection";
import type { AppBodyProps } from "@/features/apps/types";
import { consumerOwner } from "../../../../../cod-shared/apps/catalog";

type MetaTab = "pixel" | "ads";

const tabFromUrl = (): MetaTab => (new URLSearchParams(window.location.search).get("tab") === "ads" ? "ads" : "pixel");

/**
 * The Meta App, in two tabs: the Pixel and the conversions sent to Meta (the
 * Built-in Consumer it keeps), and ads reporting, which reads from Meta.
 * `?tab=ads` opens the second, so other pages can link to it.
 */
export default function MetaApp({ canManage, onSaved }: AppBodyProps) {
  const t = useT("apps");
  const [tab, setTab] = useState<MetaTab>(tabFromUrl);

  function choose(next: MetaTab) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "ads") url.searchParams.set("tab", "ads");
    else url.searchParams.delete("tab");
    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <div className="space-y-5">
      <Tabs<MetaTab>
        label={t("meta_tabs.label")}
        value={tab}
        onChange={choose}
        items={[
          { key: "pixel", label: t("meta_tabs.pixel"), icon: Radio },
          { key: "ads", label: t("meta_tabs.ads"), icon: BarChart3 },
        ]}
      />
      {tab === "pixel" ? (
        <div className="space-y-6">
          <MetaSetupSection canManage={canManage} onSaved={onSaved} />
          <MetaConversions canManage={canManage} onChanged={onSaved} />
        </div>
      ) : (
        <AdsReportingSection canManage={canManage} />
      )}
    </div>
  );
}

function MetaConversions({ canManage, onChanged }: { canManage: boolean; onChanged: () => void }) {
  const t = useT("apps");
  const events = useT("events");
  const [consumers, setConsumers] = useState<EventConsumer[] | null>(null);
  const [failed, setFailed] = useState(false);

  async function load() {
    try {
      setConsumers((await listEventConsumers()).filter((consumer) => consumerOwner(consumer.kind) === "meta"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <Card title={t("conversions.title")} subtitle={t("conversions.subtitle")} flush>
      {failed ? (
        <p role="alert" className="border-t border-border px-4 py-4 text-sm text-destructive">{events("integrations.load_error")}</p>
      ) : consumers === null ? (
        <div role="status" aria-busy="true" className="border-t border-border p-4">
          <div className="h-12 shimmer rounded-lg" />
        </div>
      ) : consumers.length === 0 ? (
        <p className="border-t border-border px-4 py-4 text-sm text-muted-foreground">{t("conversions.none")}</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {consumers.map((consumer) => (
            <ConsumerRow
              key={consumer.id}
              consumer={consumer}
              canManage={canManage}
              onChanged={() => {
                void load();
                onChanged();
              }}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}
