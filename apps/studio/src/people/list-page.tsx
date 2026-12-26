import { domainsIn } from "@repo/definition";
import {
  DataTable,
  Page,
  useCursorPages,
  useFormat,
  type Action,
  type Column,
  type Filter,
  type KeptView,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect } from "react";

import { api, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { stillThere, toAddress, toView, whereOf, withKnownColumns } from "../lists/address.ts";
import { useFieldColumns } from "../lists/field-columns.tsx";
import { useFieldFilters, usePeriods } from "../lists/filters.ts";
import { LostFilters } from "../lists/lost-filters.tsx";
import { usePlaying } from "../lists/playing.tsx";
import { useTeamViews } from "../lists/team-views.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { keepWay } from "../lists/way.ts";
import { mostAtOnce } from "../many/use-send.ts";
import { useCan } from "../shell/me.ts";
import { useNewOne, usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import { nameOfPerson, peopleQuery } from "./data.ts";
import { useHasLanguages, useTitlesIn, type Accounts } from "./fields.ts";
import { useManyPeople } from "./many.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/people/");
const pageSize = 50;

type Row = Answer<"accounts.list">["items"][number];

/** Everybody whom the website knows, also without an account. */
export function PeoplePage() {
  const { accounts } = useSite();
  return accounts ? <People accounts={accounts} /> : <NotFound />;
}

/** The list as the parts for collections see it, with the site's own fields and those of Pakshi. */
function useList({ fields, filters }: Accounts) {
  const { languages } = useSite();
  return {
    made: "records",
    title: null,
    columns: Object.keys(fields),
    todo: null,
    owned: false,
    fields: {
      ...fields,
      name: { kind: "text" },
      hasAccount: { kind: "boolean" },
      language: { kind: "select", options: languages },
    },
    filters: [...filters, "name", "hasAccount", "language", "createdAt"],
  } as const satisfies Parameters<typeof stillThere>[1] &
    Parameters<typeof useFieldColumns>[0]["collection"];
}

function useFilters({ fields, filters }: Accounts): readonly Filter[] {
  const text = useWords(words);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const hasLanguages = useHasLanguages();
  const { past } = usePeriods();
  // Only whoever may give access can look through what a field points at.
  const canSearch = useCan()("people.edit");
  const own = useFieldFilters({ name: "accounts", fields, filters }, "accounts");
  return [
    {
      name: "hasAccount",
      label: text.account,
      kind: "choice",
      takesOne: true,
      choices: [
        { value: "true", label: text.hasOne },
        { value: "false", label: text.hasNone },
      ],
    },
    ...own.filter(({ kind }) => canSearch || kind !== "pick"),
    ...(hasLanguages
      ? [
          {
            name: "language",
            label: text.language,
            kind: "choice",
            choices: languages.map((value) => ({ value, label: languageName(value) })),
          } as const,
        ]
      : []),
    { name: "createdAt", label: text.added, kind: "days", presets: past },
  ];
}

function People({ accounts }: { accounts: Accounts }) {
  const text = useWords(words);
  const domains = domainsIn(accounts.join);
  const names = usePageNames();
  const newOne = useNewOne();
  const { moment } = useFormat();
  const clock = useClock();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const languageName = useSiteLanguageName();
  const hasLanguages = useHasLanguages();
  const can = useCan();
  const list = useList(accounts);
  const filters = useFilters(accounts);

  const search = route.useSearch();
  const everybody: SavedView = { id: "all", name: text.all, view: {} };
  const askedOf = (_: SavedView, { search: words, filters, sort }: KeptView) =>
    ({
      search: words.trim() || null,
      where: whereOf(list, filters, clock),
      orderBy: sort ? [[sort.by, sort.isDescending ? "desc" : "asc"] as const] : [],
    }) as const;
  const { lists, openOf, isLoading, savingOf } = useTeamViews({
    operation: "accounts.list",
    collection: null,
    lists: [everybody],
    everything: everybody,
    askedOf,
    countOf: async (question, signal) => {
      const input = { ...question, limit: 1, cursor: null, total: true };
      return (await api.call("accounts.list", input, { signal })).total ?? 0;
    },
  });
  const wanted = stillThere(search, list, lists);
  const open = openOf(toView(wanted, "all"));
  // Whatever else the address asks for, a list that lost a part of its question shows nothing.
  const asks = open.isBroken ? { list: open.id } : wanted;
  const view = toView(asks, "all");
  const { cursor, pages } = useCursorPages(view);
  const asked = askedOf(open, view);
  const shown = {
    enabled: !open.isBroken && !(isLoading && search.list !== undefined),
    placeholderData: keepPreviousData,
  };
  const firstPage = { ...asked, limit: pageSize, cursor: null, total: true };
  const { data: { total, seen } = {} } = useQuery({
    ...peopleQuery(firstPage),
    ...shown,
    select: ({ total, seen }) => ({ total: total ?? 0, seen: seen ?? "" }),
  });
  const query = useQuery({
    ...peopleQuery(cursor === null ? firstPage : { ...asked, limit: pageSize, cursor }),
    ...shown,
  });
  const rows = query.data?.items;

  const ofFields = useFieldColumns<Row & { readonly title: string }>({
    collection: { ...list, fields: accounts.fields },
    titles: useTitlesIn(accounts, rows?.map(({ values }) => values) ?? []),
    playing: usePlaying(),
    // The server sorts people only by their name and by when they came.
    isInOneOrder: true,
    sent: accounts.filters,
    usual: 2,
  });
  const columns: readonly Column<Row>[] = [
    { name: "email", label: text.email, onPhone: "below", cell: ({ email }) => email },
    {
      name: "phone",
      label: text.phone,
      onPhone: "below",
      cell: ({ phone }) => phone && <bdi dir="ltr">{phone}</bdi>,
    },
    ...ofFields.columns.map((column) => ({
      ...column,
      onPhone: "hidden" as const,
      cell: (row: Row) => column.cell({ ...row, title: nameOfPerson(row) }),
    })),
    {
      name: "hasAccount",
      label: text.account,
      onPhone: "hidden",
      cell: ({ hasAccount, blockedAt }) =>
        blockedAt !== null ? text.isBlocked : hasAccount ? text.hasOne : text.hasNone,
    },
    ...(hasLanguages
      ? [
          {
            name: "language",
            label: text.language,
            isExtra: true,
            cell: ({ language }: Row) => language && languageName(language),
          },
        ]
      : []),
    {
      name: "createdAt",
      label: text.added,
      isSortable: true,
      onPhone: "beside",
      cell: ({ createdAt }) => moment(createdAt),
    },
  ];
  const address = withKnownColumns(asks, columns);
  useEffect(() => {
    if (rows) keepWay("accounts", { address, ids: rows.map(({ id }) => id) });
  }, [address, rows]);

  const show = (next: ListView) => {
    whileHere(() => navigate({ to: "/people", search: toAddress(next), replace: true }));
  };
  const add: Action = {
    label: newOne("people"),
    icon: <Plus aria-hidden />,
    link: <Link to="/people/new" />,
  };
  const canEdit = can("people.edit");
  const many = useManyPeople({
    collection: { name: "accounts", label: names.people },
    area: "people",
    asked,
    total: total ?? 0,
    seen: seen ?? "",
  });
  return (
    <Page title={names.people} {...(canEdit && { mainAction: add })}>
      <LostFilters asked={search} known={wanted} />
      <DataTable
        label={names.people}
        rows={rows}
        total={total}
        title={{
          name: "name",
          label: text.name,
          isSortable: true,
          textOf: nameOfPerson,
          linkTo: ({ id }) => <Link to="/people/$id" params={{ id }} />,
        }}
        columns={columns}
        filters={filters}
        search={text.search}
        chosenIn={JSON.stringify({ ...asked, orderBy: null })}
        view={toView(address, "all")}
        onView={show}
        views={lists}
        {...savingOf(view)}
        {...(canEdit && { bulkActions: many.bulkActions, mostAtOnce })}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{
          title: text.none,
          text: domains
            ? text.noneWhyDomains(domains.join(", "))
            : accounts.join === "invited"
              ? text.noneWhyInvited
              : text.noneWhy,
          ...(canEdit && { action: add }),
        }}
      />
      {many.dialog}
    </Page>
  );
}
