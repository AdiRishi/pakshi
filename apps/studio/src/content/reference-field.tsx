import type { ContentDraft } from "@pakshi/staff";
import { keepPreviousData, useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { buttonClass, IconButton } from "../components/button.tsx";
import { Picker, useSettled } from "../components/picker.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { useLanguageName } from "../i18n/index.ts";
import { collectionKey, entryQuery, useConfig } from "./data.ts";
import { titleOf } from "./entries.ts";
import { EntryTitle } from "./entry-title.tsx";
import { useScope, type ReferenceFieldProps } from "./scope.ts";

export function ReferenceField({ label, input, onChange }: ReferenceFieldProps) {
  const { t } = useTranslation();
  const { locale, readOnly } = useScope();
  const { collection, many = false } = input.field;
  const fields = useConfig().collections[collection]?.fields ?? {};
  const ids = input.value;
  const drafts = useQueries({
    queries: ids.map((id) => entryQuery(collection, id, locale)),
    combine: (results) => new Map(results.map(({ data }, index) => [ids[index], data])),
  });

  function titleFor(id: string) {
    const draft = drafts.get(id);
    return (draft && titleOf(fields, draft.data)) || t("content.untitled");
  }

  function set(value: readonly string[]) {
    onChange((current) => (current.type === "reference" ? { ...current, value } : current));
  }

  return (
    <div>
      {ids.length === 0 && readOnly && <p className="text-muted">{t("content.noReference")}</p>}
      <div className={many && !readOnly ? "-ml-2.5" : "-ml-3"}>
        <SortableList
          items={ids.map((key) => ({ key }))}
          nameOf={({ key }) => titleFor(key)}
          disabled={readOnly || !many}
          onChange={(next) => set(next.map(({ key }) => key))}
        >
          {({ key }) => (
            <Reference
              key={key}
              collection={collection}
              id={key}
              title={titleFor(key)}
              draft={drafts.get(key)}
              sortable={many}
              onRemove={() => set(ids.filter((id) => id !== key))}
            />
          )}
        </SortableList>
      </div>
      {!readOnly && (
        <EntryPicker
          label={label}
          collection={collection}
          chosen={ids}
          action={t(
            many
              ? "content.addReference"
              : ids.length
                ? "content.changeReference"
                : "content.chooseReference",
          )}
          onPick={(id) => set(many ? [...ids, id] : [id])}
        />
      )}
    </div>
  );
}

interface ReferenceProps {
  collection: string;
  id: string;
  title: string;
  /** Undefined while it loads, and null when the entry no longer exists. */
  draft: ContentDraft | null | undefined;
  sortable: boolean;
  onRemove: () => void;
}

function Reference({ collection, id, title, draft, sortable, onRemove }: ReferenceProps) {
  const { t } = useTranslation();
  const { locale, readOnly } = useScope();
  const languageName = useLanguageName();
  const config = useConfig();

  return (
    <SortableRow
      id={id}
      name={title}
      disabled={readOnly || !sortable}
      summary={
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {draft ? <EntryTitle draft={draft} /> : draft === null && t("content.missingReference")}
          </span>
          {draft && !draft.live && (
            <span className="text-beak-ink block text-pretty">
              {t(
                config.locales.length > 1 ? "content.referenceHiddenIn" : "content.referenceHidden",
                {
                  language: languageName(locale),
                },
              )}
            </span>
          )}
        </span>
      }
      action={
        <>
          {draft && (
            <Link
              to="/content/$collection/$entry"
              params={{ collection, entry: id }}
              search={{ locale }}
              target="_blank"
              rel="noreferrer"
              aria-label={t("content.openReference", { entry: title })}
              title={t("content.openReference", { entry: title })}
              className={buttonClass({ variant: "quiet", iconOnly: true })}
            >
              <ExternalLink aria-hidden />
            </Link>
          )}
          {!readOnly && (
            <IconButton label={t("content.removeReference", { entry: title })} onClick={onRemove}>
              <X aria-hidden />
            </IconButton>
          )}
        </>
      }
    />
  );
}

interface EntryPickerProps {
  label: string;
  collection: string;
  chosen: readonly string[];
  action: string;
  onPick: (id: string) => void;
}

function EntryPicker({ label, collection, chosen, action, onPick }: EntryPickerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const { drafts, error, isFetching } = useCandidates(collection, text.trim(), open);
  const items = drafts.filter(({ id }) => !chosen.includes(id));
  const config = useConfig();
  const fields = config.collections[collection]?.fields ?? {};

  return (
    <Picker
      label={label}
      action={action}
      items={items}
      titleOf={(draft) => titleOf(fields, draft.data)}
      error={error}
      busy={isFetching}
      text={text}
      onText={setText}
      open={open}
      onOpen={setOpen}
      onPick={onPick}
    >
      {(draft) => (
        <>
          <span className="min-w-0 flex-1 truncate">
            <EntryTitle draft={draft} />
          </span>
          {!draft.live && <span className="text-muted">{t("content.state.draft")}</span>}
        </>
      )}
    </Picker>
  );
}

/** Also searches the default language, because an entry may not be translated yet. */
function useCandidates(collection: string, text: string, enabled: boolean) {
  const { locale } = useScope();
  const { defaultLocale } = useConfig();
  const q = useSettled(text);
  return useQueries({
    queries: [...new Set([locale, defaultLocale])].map((searched) => ({
      queryKey: [...collectionKey(collection), "pick", searched, q],
      queryFn: () => api.content("list", { collection, locale: searched, ...(q && { q }) }),
      placeholderData: keepPreviousData,
      enabled,
    })),
    combine: ([own, original]) => {
      const drafts = new Map<string, ContentDraft>();
      for (const draft of [...(own?.data?.items ?? []), ...(original?.data?.items ?? [])]) {
        if (!drafts.has(draft.id)) drafts.set(draft.id, draft);
      }
      return {
        drafts: [...drafts.values()],
        error: own?.error ?? original?.error,
        isFetching: Boolean(own?.isFetching || original?.isFetching),
      };
    },
  });
}
