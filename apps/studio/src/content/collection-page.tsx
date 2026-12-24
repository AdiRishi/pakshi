import type { ContentDraft, DraftPage, Fields } from "@pakshi/staff";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api, can } from "../api.ts";
import { useClock } from "../clock.ts";
import { buttonClass } from "../components/button.tsx";
import { ExportList } from "../components/export-link.tsx";
import { controlClass } from "../components/field.tsx";
import { LoadMore } from "../components/load-more.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { TimeZoneNote } from "../components/time-zone-note.tsx";
import { capitalize, formatMoment, formatRecent } from "../format.ts";
import { useLanguageName } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { collectionKey, unsaved, useConfig, usePlace } from "./data.ts";
import { collectionLabel, firstDate } from "./entries.ts";
import { EntryTitle } from "./entry-title.tsx";
import { ScheduleMark, StateMark } from "./state-mark.tsx";

export function CollectionPage() {
  const { t } = useTranslation();
  const place = usePlace();
  if (!place) return <Empty title={t("error.notFound")} />;
  return <Entries key={place.collection} {...place} />;
}

type Place = NonNullable<ReturnType<typeof usePlace>>;

function Entries({ collection, definition, locale }: Place) {
  const { t } = useTranslation();
  const config = useConfig();
  const session = useSession();
  const languageName = useLanguageName();
  const { q } = useSearch({ from: "/content/$collection" });
  const navigate = useNavigate({ from: "/content/$collection" });
  const canEdit = can(session, "content.edit");
  const label = collectionLabel(config, collection);
  const collections = Object.keys(config.collections);
  const drafts = useInfiniteQuery({
    queryKey: [...collectionKey(collection), "list", locale, q],
    queryFn: ({ pageParam }) =>
      api.content("list", {
        collection,
        locale,
        ...(q && { q }),
        ...(pageParam && { cursor: pageParam }),
      }),
    initialPageParam: "",
    getNextPageParam: (page: DraftPage) => page.nextCursor,
    placeholderData: keepPreviousData,
  });
  const items = drafts.data?.pages.flatMap((page) => page.items);

  return (
    <div className="h-full overflow-y-auto">
      <title>{label}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10">
        <header className="grid gap-4 px-5 lg:px-8">
          <div className="flex items-center justify-between gap-4">
            <h1 className="min-w-0 truncate text-xl">{label}</h1>
            <div className="flex shrink-0 gap-2">
              {items && items.length > 0 && (
                <ExportList
                  module="content"
                  name="export"
                  query={{ collection, locale, ...(q && { q }) }}
                />
              )}
              {canEdit && (
                <Link
                  to="/content/$collection/$entry"
                  params={{ collection, entry: unsaved }}
                  search={{ locale }}
                  className={buttonClass({ variant: "primary" })}
                >
                  <Plus aria-hidden />
                  {t("content.new")}
                </Link>
              )}
            </div>
          </div>
          {collections.length > 1 && (
            <select
              aria-label={t("content.collection")}
              value={collection}
              onChange={({ target }) => {
                navigate({
                  to: "/content/$collection",
                  params: { collection: target.value },
                  search: { locale },
                }).catch(reportError);
              }}
              className={clsx(controlClass, "lg:hidden")}
            >
              {collections.map((name) => (
                <option key={name} value={name}>
                  {collectionLabel(config, name)}
                </option>
              ))}
            </select>
          )}
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <SearchBox
                label={t("content.search")}
                value={q ?? ""}
                onChange={(next) => {
                  navigate({
                    to: ".",
                    replace: true,
                    search: (previous) => ({ ...previous, q: next || undefined }),
                  }).catch(reportError);
                }}
              />
            </div>
            {config.locales.length > 1 && (
              <select
                aria-label={t("content.language")}
                value={locale}
                onChange={({ target }) => {
                  navigate({
                    to: ".",
                    search: (previous) => ({ ...previous, locale: target.value }),
                  }).catch(reportError);
                }}
                className={clsx(controlClass, "flex-[0_0_9.5rem]")}
              >
                {config.locales.map((name) => (
                  <option key={name} value={name}>
                    {capitalize(languageName(name))}
                  </option>
                ))}
              </select>
            )}
          </div>
        </header>

        {drafts.isPending && <Loading rows={6} />}
        {drafts.isError && !items && (
          <LoadFailed error={drafts.error} retry={() => drafts.refetch()} />
        )}
        {items?.length === 0 &&
          (q ? (
            <Empty title={t("content.emptySearch")} help={t("content.emptySearchHelp")} />
          ) : (
            <Empty
              title={t("content.empty")}
              help={t(canEdit ? "content.emptyHelp" : "content.emptyReadHelp")}
            />
          ))}
        <TimeZoneNote
          times={(items ?? []).map(({ updatedAt }) => updatedAt)}
          className="text-muted px-5 pt-4 text-sm lg:px-8"
        />
        <ul
          className={clsx(
            "mt-3 px-2 transition-opacity lg:px-5",
            drafts.isPlaceholderData && "opacity-60",
          )}
        >
          {items?.map((draft) => (
            <li key={draft.id}>
              <Row draft={draft} fields={definition.fields} />
            </li>
          ))}
        </ul>
        <LoadMore query={drafts} label={t("content.more")} className="px-5 pt-3 lg:px-8" />
      </div>
    </div>
  );
}

function Row({ draft, fields }: { draft: ContentDraft; fields: Fields }) {
  const { t } = useTranslation();
  const clock = useClock();
  const { collection, id, locale, updatedAt } = draft;
  const date = Date.parse(firstDate(fields, draft.data));
  return (
    <Link
      to="/content/$collection/$entry"
      params={{ collection, entry: id }}
      search={{ locale }}
      className="hover:bg-mist grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-lg px-3 py-3 transition-colors duration-150 sm:grid-cols-[minmax(0,1fr)_15rem_4.5rem]"
    >
      <span className="min-w-0">
        <span className="block truncate text-base font-medium">
          <EntryTitle draft={draft} />
        </span>
        {!Number.isNaN(date) && (
          <span className="text-muted">{formatMoment(date, clock, "medium")}</span>
        )}
      </span>
      <span className="text-muted max-sm:order-last max-sm:col-span-2 sm:pt-0.5">
        <StateMark fields={fields} draft={draft} />
        {draft.scheduledAt !== null && <ScheduleMark at={draft.scheduledAt} />}
      </span>
      <time
        dateTime={new Date(updatedAt).toISOString()}
        title={formatMoment(updatedAt, clock)}
        className="text-muted pt-0.5 text-right tabular-nums"
      >
        <span className="sr-only">{t("content.updated")} </span>
        {formatRecent(updatedAt, clock)}
      </time>
    </Link>
  );
}
