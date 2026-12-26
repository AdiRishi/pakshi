import { isSameEverywhere } from "@repo/definition";
import {
  DataTable,
  Page,
  toast,
  useCursorPages,
  useFormat,
  type Action,
  type Column,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus, Trash2, Undo2 } from "lucide-react";
import { useEffect } from "react";

import { api, type Answer, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { stillThere, toAddress, toView, whereOf, withKnownColumns } from "../lists/address.ts";
import { recordingIn, useFieldColumns } from "../lists/field-columns.tsx";
import { useFieldFilters, usePeriods } from "../lists/filters.ts";
import { PlayingNow, usePlaying } from "../lists/playing.tsx";
import { keepWay } from "../lists/way.ts";
import { useClock, useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { deletedQuery, entriesPage, refreshLists } from "./data.ts";
import { words } from "./list-words.ts";
import { EntryMark } from "./state.tsx";

const route = getRouteApi("/studio/content/$collection/");
const pageSize = 50;

type Row = Answer<"content.list">["items"][number];

interface List extends SavedView {
  readonly show: Question<"content.list">["show"];
}

/** All of them, then what somebody still has to do, and what each language lacks. */
function useLists(collection: Collection): readonly List[] {
  const text = useWords(words);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const list = (show: List["show"], id: string, name: string, title: string, why: string) => ({
    id,
    name,
    show,
    view: {},
    empty: { title, text: why },
  });
  return [
    { id: "all", name: text.all, show: "all", view: {} },
    list("published", "published", text.isOnline, text.onlineNone, text.onlineNoneWhy),
    list("draft", "draft", text.drafts, text.draftsDone, text.draftsDoneWhy),
    list("changed", "changed", text.changed, text.changedDone, text.changedDoneWhy),
    list("review", "review", text.review, text.reviewDone, text.reviewDoneWhy),
    list("scheduled", "scheduled", text.planned, text.plannedDone, text.plannedDoneWhy),
    ...(languages.length > 1 && !isSameEverywhere(collection)
      ? languages.map((language) => {
          const name = languageName(language);
          const id = `missing ${language}`;
          const done = text.missingDone(name);
          return {
            ...list({ missingIn: language }, id, text.missingIn(name), done, text.missingDoneWhy),
            group: { name: text.missing, choice: name },
          };
        })
      : []),
  ];
}

export function EntriesPage({ collection }: { collection: Collection }) {
  const text = useWords(words);
  const { name, label, can } = collection;
  const { list } = route.useSearch();
  const isDeleted = can.delete && list === "deleted";
  const add: Action = {
    label: text.new,
    icon: <Plus aria-hidden />,
    link: (
      <Link
        to="/content/$collection/$id"
        params={() => ({ collection: name, id: crypto.randomUUID() })}
        search={{ isNew: true }}
      />
    ),
  };
  return (
    <Page
      title={label}
      {...(can.create && { mainAction: add })}
      more={
        can.delete
          ? [
              [
                {
                  label: text.showDeleted,
                  icon: <Trash2 aria-hidden />,
                  link: (
                    <Link
                      to="/content/$collection"
                      params={{ collection: name }}
                      search={{ list: "deleted" }}
                    />
                  ),
                },
              ],
            ]
          : []
      }
    >
      {isDeleted ? (
        <Deleted collection={collection} />
      ) : (
        <Entries key={name} collection={collection} add={can.create ? add : undefined} />
      )}
    </Page>
  );
}

function useShow({ name }: Collection) {
  const navigate = useNavigate();
  return (view: ListView) => {
    navigate({
      to: "/content/$collection",
      params: { collection: name },
      search: toAddress(view),
      replace: true,
    }).catch(reportError);
  };
}

interface EntriesProps {
  collection: Collection;
  add: Action | undefined;
}

function Entries({ collection, add }: EntriesProps) {
  const text = useWords(words);
  const clock = useClock();
  const { languages } = useSite();
  const { name, label } = collection;
  const lists = useLists(collection);
  const search = stillThere(route.useSearch(), collection, lists);
  const view = toView(search, "all");
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...entriesPage({
      collection: name,
      language: languages[0],
      show: lists.find(({ id }) => id === view.id)?.show ?? "all",
      search: view.search.trim() || null,
      where: whereOf(collection, view.filters, clock),
      orderBy: view.sort ? [[view.sort.by, view.sort.isDescending ? "desc" : "asc"]] : [],
      limit: pageSize,
      cursor,
    }),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items;
  const playing = usePlaying();
  const { title, columns, recordings } = useEntryColumns({
    collection,
    rows: rows ?? [],
    titles: query.data?.titles ?? [],
    playing,
  });
  const address = withKnownColumns(search, columns);
  const { past } = usePeriods();
  const filters = useFieldFilters(collection, "content");
  const linkTo = ({ id }: Pick<Row, "id">) => (
    <Link to="/content/$collection/$id" params={{ collection: name, id }} />
  );

  useEffect(() => {
    if (rows) keepWay(name, { address, ids: rows.map(({ id }) => id) });
  }, [name, address, rows]);

  return (
    <>
      <DataTable
        label={label}
        rows={rows}
        title={{ ...title, linkTo }}
        columns={columns}
        filters={[
          ...filters,
          { name: "updatedAt", label: text.lastChange, kind: "days", presets: past },
        ]}
        search={text.search}
        view={toView(address, "all")}
        onView={useShow(collection)}
        views={lists}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none, text: text.noneWhy, ...(add && { action: add }) }}
      />
      <PlayingNow
        playing={playing}
        recordings={(rows ?? []).flatMap((row) =>
          recordings.flatMap(({ name: column, label: what }) => {
            const file = recordingIn(row, column);
            if (!file) return [];
            const own = { row: row.id, column, file, label: what };
            return [{ ...own, title: title.textOf(row), opens: linkTo(row) }];
          }),
        )}
      />
    </>
  );
}

interface EntryColumnsOptions extends Omit<Parameters<typeof useFieldColumns>[0], "sent"> {
  rows: readonly Row[];
}

/** Where an entry stands, its fields, its languages, and who changed it when. */
function useEntryColumns({ collection, rows, ...options }: EntryColumnsOptions) {
  const text = useWords(words);
  const { moment } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const added = additionsTo(collection.name).useColumns(rows);
  const ofFields = useFieldColumns<Row>({
    ...options,
    collection,
    sent: collection.columns,
    usual: 2,
  });
  const columns: Column<Row>[] = [
    {
      name: "state",
      label: text.state,
      onPhone: "beside",
      cell: (row) => <EntryMark state={row} />,
    },
    ...added,
    // The state stands beside the title already.
    ...ofFields.columns.map((column) =>
      column.onPhone === "beside" ? { ...column, onPhone: "below" as const } : column,
    ),
    ...(languages.length > 1 && !isSameEverywhere(collection)
      ? [
          {
            name: "languages",
            label: text.languages,
            cell: ({ published }: Row) => {
              if (!published.length) return "";
              const lacks = languages.filter((one) => !published.some((l) => l.language === one));
              return lacks.length ? text.lacks(lacks.map(languageName)) : text.inAll;
            },
          },
        ]
      : []),
    {
      name: "updatedAt",
      label: text.lastChange,
      isSortable: ofFields.isSortable("updatedAt"),
      cell: ({ updatedAt, updatedBy }) =>
        updatedBy === null ? moment(updatedAt) : text.lastChangeBy(moment(updatedAt), updatedBy),
    },
  ];
  return { ...ofFields, columns };
}

/** What somebody can bring back for 30 days. */
function Deleted({ collection }: { collection: Collection }) {
  const text = useWords(words);
  const { moment } = useFormat();
  const { languages } = useSite();
  const { name, label } = collection;
  const client = useQueryClient();
  const navigate = useNavigate();
  const lists = useLists(collection);
  const view = toView({ list: "deleted" }, "deleted");
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...deletedQuery({ collection: name, language: languages[0], cursor }),
    placeholderData: keepPreviousData,
  });
  return (
    <DataTable
      label={label}
      rows={query.data?.items}
      title={{ name: "title", label: text.name, textOf: ({ title }) => title || text.untitled }}
      columns={[
        { name: "deletedAt", label: text.deletedOn, cell: ({ deletedAt }) => moment(deletedAt) },
      ]}
      actionsOf={({ id }) => [
        [
          {
            label: text.bringBack,
            icon: <Undo2 aria-hidden />,
            onAction: async () => {
              await api.call("content.bring_back", { collection: name, id });
              toast.success(text.isBack);
              await navigate({
                to: "/content/$collection/$id",
                params: { collection: name, id },
              });
              await refreshLists(client);
            },
          },
        ],
      ]}
      view={view}
      onView={useShow(collection)}
      views={[
        ...lists,
        {
          id: "deleted",
          name: text.deleted,
          view: {},
          empty: { title: text.deletedNone, text: `${text.deletedWhy} ${text.comesBack}` },
        },
      ]}
      pages={pages(query.data?.nextCursor)}
      isLoading={query.isPlaceholderData}
      error={query.error}
      onRetry={async () => {
        await query.refetch();
      }}
      empty={{ title: text.deletedNone, text: text.deletedWhy }}
    />
  );
}
