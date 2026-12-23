import { Combobox } from "@base-ui/react/combobox";
import type { ContentDraft } from "@pakshi/staff";
import { keepPreviousData, useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button, buttonClass, IconButton } from "../components/button.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { useLanguageName } from "../i18n/index.ts";
import { collectionKey, entryQuery, useConfig } from "./data.ts";
import { titleOf } from "./entries.ts";
import { EntryTitle } from "./entry-title.tsx";
import type { InputOf } from "./inputs.ts";
import { useScope, type Amend } from "./scope.ts";

interface ReferenceFieldProps {
  label: string;
  input: InputOf<"reference">;
  onChange: (amend: Amend) => void;
}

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
        <Picker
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

interface PickerProps {
  label: string;
  collection: string;
  chosen: readonly string[];
  action: string;
  onPick: (id: string) => void;
}

function Picker({ label, collection, chosen, action, onPick }: PickerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const { drafts, error, isFetching } = useCandidates(collection, text.trim(), open);
  const items = drafts.filter(({ id }) => !chosen.includes(id));
  const config = useConfig();
  const fields = config.collections[collection]?.fields ?? {};

  return (
    <Combobox.Root<ContentDraft>
      items={items}
      filter={null}
      value={null}
      open={open}
      onOpenChange={setOpen}
      inputValue={text}
      onInputValueChange={setText}
      itemToStringLabel={(draft) => titleOf(fields, draft.data)}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(draft) => {
        if (!draft) return;
        onPick(draft.id);
        setText("");
      }}
    >
      <div className="mt-1">
        <Combobox.Trigger render={<Button />} aria-label={`${label}, ${action}`}>
          {action}
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-40 outline-none"
        >
          <Combobox.Popup
            aria-busy={isFetching}
            className="text-ink shadow-pop w-88 max-w-(--available-width) origin-(--transform-origin) overflow-hidden rounded-xl bg-white transition duration-150 ease-out outline-none data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0"
          >
            <div className="border-line relative border-b">
              <Search
                aria-hidden
                className="text-muted pointer-events-none absolute inset-y-0 left-3.5 my-auto size-4"
              />
              <Combobox.Input
                aria-label={t("content.searchReference", { field: label })}
                placeholder={t("content.search")}
                className="placeholder:text-muted h-11 w-full bg-white pr-3 pl-10 text-base outline-none lg:text-sm"
              />
            </div>
            <Combobox.Status className="text-muted px-3.5 not-empty:py-3">
              {error ? describeError(t, error) : null}
            </Combobox.Status>
            <Combobox.Empty className="text-muted px-3.5 not-empty:py-3">
              {error || isFetching ? null : t("content.emptySearch")}
            </Combobox.Empty>
            <Combobox.List className="max-h-[min(18rem,var(--available-height))] overflow-y-auto overscroll-contain p-1.5 data-empty:hidden">
              {(draft: ContentDraft) => (
                <Combobox.Item
                  key={draft.id}
                  value={draft}
                  className="data-highlighted:bg-mist flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 outline-none select-none lg:min-h-9"
                >
                  <span className="min-w-0 flex-1 truncate">
                    <EntryTitle draft={draft} />
                  </span>
                  {!draft.live && <span className="text-muted">{t("content.state.draft")}</span>}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** Also searches the default language, because an entry may not be translated yet. */
function useCandidates(collection: string, text: string, enabled: boolean) {
  const { locale } = useScope();
  const { defaultLocale } = useConfig();
  const [q, setQ] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setQ(text), 200);
    return () => clearTimeout(timer);
  }, [text]);
  return useQueries({
    queries: [...new Set([locale, defaultLocale])].map((searched) => ({
      queryKey: [...collectionKey(collection), "pick", searched, q],
      queryFn: () => api.content.drafts(collection, { locale: searched, ...(q && { q }) }),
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
