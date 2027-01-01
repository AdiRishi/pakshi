import { isSameEverywhere } from "@repo/definition";
import {
  DataTable,
  Page,
  toast,
  useCursorPages,
  useFormat,
  type Action,
  type Column,
  type KeptView,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus, Trash2, Undo2 } from "lucide-react";

import { api, type Answer, type Question } from "../api.ts";
import {
  contentDates,
  stillThere,
  toAddress,
  toView,
  whereOf,
  withKnownColumns,
} from "../lists/address.ts";
import { recordingIn, useFieldColumns } from "../lists/field-columns.tsx";
import { useFieldFilters, usePeriods } from "../lists/filters.ts";
import { LostFilters } from "../lists/lost-filters.tsx";
import { PlayingNow, usePlaying } from "../lists/playing.tsx";
import { TeamViews, useTeamViews } from "../lists/team-views.tsx";
import { useWhileHere } from "../lists/use-while-here.ts";
import { useKeepWay, useListPages } from "../lists/way.ts";
import { mostAtOnce } from "../many/use-send.ts";
import { useClock, useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { deletedQuery, entriesPage, refreshLists } from "./data.ts";
import { useManyDeleted, useManyEntries } from "./many.tsx";
import { EntryMark } from "./state.tsx";
import { useListWords } from "./use-list-words.ts";

const route = getRouteApi("/studio/content/$collection/");
const pageSize = 50;

type Row = Answer<"content.list">["items"][number];

interface List extends SavedView {
  readonly show: Question<"content.list">["show"];
}

/** All of them, then what somebody still has to do, and what each language lacks. */
function useLists(collection: Collection, own: readonly SavedView[] = []) {
  const text = useListWords(collection.name);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const list = (show: List["show"], id: string, name: string, title: string, why: string) => ({
    id,
    name,
    show,
    view: {},
    empty: { title, text: why },
  });
  const everything: List = { id: "all", name: text.all, show: "all", view: {} };
  const lists: readonly List[] = [
    everything,
    list("published", "published", text.isOnline, text.onlineNone, text.onlineNoneWhy),
    ...own.map((one) => ({ ...one, show: "all" as const })),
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
    ...(languages.length > 1 && !isSameEverywhere(collection)
      ? languages.map((language) => {
          const name = languageName(language);
          const id = `changed ${language}`;
          return {
            ...list(
              { changedIn: language },
              id,
              text.changedIn(name),
              text.changedDone,
              text.changedDoneWhy,
            ),
            group: { name: text.changedInOne, choice: name },
          };
        })
      : []),
  ];
  return { lists, everything };
}

export function EntriesPage({ collection }: { collection: Collection }) {
  const text = useListWords(collection.name);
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
        <TeamViews key={name} operation="content.list" collection={name}>
          {(team) => (
            <Entries team={team} collection={collection} add={can.create ? add : undefined} />
          )}
        </TeamViews>
      )}
    </Page>
  );
}

function useShow({ name }: Collection) {
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  return (view: ListView) => {
    whileHere(() =>
      navigate({
        to: "/content/$collection",
        params: { collection: name },
        search: toAddress(view),
        replace: true,
        resetScroll: false,
      }),
    );
  };
}

interface EntriesProps {
  team: TeamViews;
  collection: Collection;
  add: Action | undefined;
}

function Entries({ collection, add, team }: EntriesProps) {
  const text = useListWords(collection.name);
  const clock = useClock();
  const { languages } = useSite();
  const { name, label } = collection;
  const own = additionsTo(name).useFilters();
  const askedOf = ({ show }: List, { search: words, filters, sort }: KeptView) =>
    ({
      collection: name,
      language: languages[0],
      show,
      search: words.trim() || null,
      where: { ...whereOf(collection, filters, clock), ...own.whereOf(filters) },
      orderBy: sort ? [[sort.by, sort.isDescending ? "desc" : "asc"] as const] : [],
    }) as const;
  const { lists, openOf, savingOf } = useTeamViews({
    team,
    ...useLists(collection, own.lists),
    askedOf,
    countOf: async (question, signal) => {
      const input = { ...question, limit: 1, cursor: null, total: true };
      return (await api.call("content.list", input, { signal })).total ?? 0;
    },
  });
  const wanted = route.useSearch();
  const compared = [...collection.filters, ...own.filters.map((filter) => filter.name)];
  const known = stillThere(wanted, { ...collection, filters: compared }, lists);
  const list = openOf(toView(known, "all"));
  const { isBroken } = list;
  // Whatever else the address asks for, a list that lost a part of its question shows nothing.
  const search = isBroken ? { list: list.id } : known;
  const view = toView(search, "all");
  const asked = askedOf(list, view);
  const { cursor, pages, chosenIn, position } = useListPages(name, view, asked);
  const shown = {
    enabled: !isBroken,
    placeholderData: keepPreviousData,
  };
  const page = { ...asked, limit: pageSize, ...(view.columns && { columns: view.columns }) };
  const firstPage = { ...page, cursor: null, total: true };
  const { data: { total, seen } = {} } = useQuery({
    ...entriesPage(firstPage),
    ...shown,
    select: ({ total, seen }) => ({ total: total ?? 0, seen: seen ?? "" }),
  });
  const query = useQuery({
    ...entriesPage(cursor === null ? firstPage : { ...page, cursor }),
    ...shown,
  });
  const found = query.data?.items;
  const isWhole =
    view.id === "all" && !view.search && !view.sort && !Object.keys(view.filters).length;
  const tree = isWhole && found ? additionsTo(name).arrange?.(found) : undefined;
  const rows = tree?.rows ?? found;
  const playing = usePlaying();
  const { title, columns, recordings, added } = useEntryColumns({
    collection,
    rows: rows ?? [],
    filters: view.filters,
    selected: view.columns,
    titles: query.data?.titles ?? [],
    playing,
  });
  const address = withKnownColumns(search, columns);
  const { past } = usePeriods();
  const many = useManyEntries({
    collection,
    area: "content",
    asked,
    titles: query.data?.titles ?? [],
  });
  const filters = useFieldFilters(collection, "content");
  const linkTo = ({ id }: Pick<Row, "id">) => (
    <Link
      to="/content/$collection/$id"
      params={{ collection: name, id }}
      search={added.search ?? {}}
    />
  );

  useKeepWay(position, address, query.isPlaceholderData ? undefined : rows?.map(({ id }) => id));

  return (
    <>
      <LostFilters asked={wanted} known={known} />
      <DataTable
        label={label}
        rows={rows}
        total={total}
        seen={seen}
        title={{ ...title, linkTo, depthOf: tree?.depthOf }}
        columns={columns}
        look={{ choice: added.choice }}
        filters={[
          ...filters,
          ...own.filters,
          ...contentDates.map(({ name, label }) => ({
            name,
            label: text[label],
            kind: "days" as const,
            presets: past,
          })),
        ]}
        search={text.search}
        chosenIn={chosenIn}
        view={toView(address, "all")}
        onView={useShow(collection)}
        views={lists}
        {...savingOf(view)}
        {...(many.bulkActions && { bulkActions: many.bulkActions, mostAtOnce })}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none, text: text.noneWhy, ...(add && { action: add }) }}
      />
      {added.footer}
      {many.dialog}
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

interface EntryColumnsOptions extends Omit<Parameters<typeof useFieldColumns>[0], "collection"> {
  collection: Collection;
  rows: readonly Row[];
  filters: ListView["filters"];
}

/** Where an entry stands, its fields, its languages, and who changed it when. */
function useEntryColumns({ collection, rows, filters, ...options }: EntryColumnsOptions) {
  const text = useListWords(collection.name);
  const { moment } = useFormat();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const added = additionsTo(collection.name).useColumns(rows, filters);
  const ofFields = useFieldColumns<Row>({
    ...options,
    collection,
    usual: 2,
  });
  const columns: Column<Row>[] = [
    {
      name: collection.fields.state ? "$state" : "state",
      label: text.state,
      onPhone: "beside",
      cell: (row) => <EntryMark state={row} collection={collection.name} />,
    },
    ...added.columns,
    // The state stands beside the title already.
    ...ofFields.columns.map((column) =>
      column.onPhone === "beside" ? { ...column, onPhone: "below" as const } : column,
    ),
    ...(languages.length > 1 && !isSameEverywhere(collection)
      ? [
          {
            name: "languages",
            label: text.languages,
            cell: ({ published, lacking }: Row) => {
              if (!published.length) return "";
              const lacks = languages.filter((one) => !published.some((l) => l.language === one));
              if (lacks.length) return text.lacks(lacks.map(languageName));
              return lacking.length ? text.lacksSome(lacking.map(languageName)) : text.inAll;
            },
          },
        ]
      : []),
    {
      name: "publishedAt",
      label: text.onlineSince,
      isExtra: true,
      isSortable: ofFields.isSortable("publishedAt"),
      cell: ({ publishedAt }) => publishedAt !== null && moment(publishedAt),
    },
    {
      name: "updatedAt",
      label: text.lastChange,
      isSortable: ofFields.isSortable("updatedAt"),
      cell: ({ updatedAt, updatedBy }) =>
        text.lastChangeBy(moment(updatedAt), updatedBy ?? text.byCode),
    },
  ];
  return { ...ofFields, columns, added };
}

/** What somebody can bring back for 30 days. */
function Deleted({ collection }: { collection: Collection }) {
  const text = useListWords(collection.name);
  const { moment } = useFormat();
  const { languages } = useSite();
  const { name, label } = collection;
  const client = useQueryClient();
  const navigate = useNavigate();
  const { lists } = useLists(collection);
  const view = toView({ list: "deleted" }, "deleted");
  const { cursor, pages } = useCursorPages(view);
  const asked = { collection: name, language: languages[0] };
  const firstPage = { ...asked, limit: pageSize, cursor: null, total: true };
  const { data: { total, seen } = {} } = useQuery({
    ...deletedQuery(firstPage),
    select: ({ total, seen }) => ({ total: total ?? 0, seen: seen ?? "" }),
  });
  const query = useQuery({
    ...deletedQuery(cursor === null ? firstPage : { ...asked, limit: pageSize, cursor }),
    placeholderData: keepPreviousData,
  });
  const bulkActions = useManyDeleted({
    collection,
    area: "content",
    asked,
  });
  return (
    <DataTable
      label={label}
      rows={query.data?.items}
      total={total}
      seen={seen}
      bulkActions={bulkActions}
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
