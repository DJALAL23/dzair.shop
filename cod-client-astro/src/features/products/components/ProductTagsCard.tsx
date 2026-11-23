import { useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { Card, Input } from "@/components/ui";
import { useT } from "@/i18n/react";

const MAX_TAGS = 30;
const MAX_TAG_LENGTH = 50;

/** The product's tags: typed and added with Enter or a comma, removed one by one. */
export function ProductTagsCard({ tags, onChange, busy }: { tags: string[]; onChange: (tags: string[]) => void; busy: boolean }) {
  const t = useT("products");
  const common = useT("common");
  const [text, setText] = useState("");

  function add(raw: string) {
    const next = [...tags];
    for (const part of raw.split(/[,،]/)) {
      const tag = part.trim().slice(0, MAX_TAG_LENGTH);
      if (tag && next.length < MAX_TAGS && !next.some((have) => have.toLocaleLowerCase() === tag.toLocaleLowerCase())) next.push(tag);
    }
    if (next.length !== tags.length) onChange(next);
    setText("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      add(text);
    } else if (event.key === "Backspace" && text === "" && tags.length > 0) {
      onChange(tags.slice(0, -1));
    }
  }

  return (
    <Card title={t("form.tags_label")}>
      {tags.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li key={tag} className="inline-flex items-center gap-1 rounded-md bg-muted py-0.5 ps-2 pe-1 text-xs font-medium text-foreground">
              <bdi>{tag}</bdi>
              <button
                type="button"
                disabled={busy}
                onClick={() => onChange(tags.filter((have) => have !== tag))}
                aria-label={`${common("remove")} ${tag}`}
                className="grid size-4 place-items-center rounded text-muted-foreground hover:bg-subtle hover:text-foreground"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        value={text}
        maxLength={MAX_TAG_LENGTH}
        dir="auto"
        placeholder={t("form.tags_placeholder")}
        aria-label={t("form.tags_label")}
        disabled={busy || tags.length >= MAX_TAGS}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={onKeyDown}
        onBlur={() => text.trim() && add(text)}
      />
    </Card>
  );
}
