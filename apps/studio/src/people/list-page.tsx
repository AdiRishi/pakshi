import { domainsIn } from "@repo/definition";
import {
  DataTable,
  Page,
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
import { Plus, Users } from "lucide-react";

import { api, ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { stillThere, toAddress, toView, whereOf, withKnownColumns } from "../lists/address.ts";
import { useFieldColumns } from "../lists/field-columns.tsx";
import { useFieldFilters, usePeriods } from "../lists/filters.ts";
import { LostFilters } from "../lists/lost-filters.tsx";
import { usePlaying } from "../lists/playing.tsx";
import { TeamViews, useTeamViews } from "../lists/team-views.tsx";
import { useWhileHere } from "../lists/use-while-here.ts";
import { useKeepWay, useListPages } from "../lists/way.ts";
import { mostAtOnce } from "../many/use-send.ts";
import { useCan } from "../shell/me.ts";
import { useNewOne, usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import { nameOfPerson, peopleQuery } from "./data.ts";
import { useHasLanguages, useTitlesIn, type Accounts } from "./fields.ts";
import { words as ofGroups } from "./group-words.ts";
import { inGroup, useGroups } from "./groups.tsx";
import { useManyPeople } from "./many.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/people/");
const pageSize = 50;

type Row = Answer<"accounts.list">["items"][number];

/** What the list calls the filter for whoever has an order. */
const hasBought = "in.buyers";

/** Whether this person can see who has bought what. */
function useSeesOrders() {
  const { shop } = useSite();
  return useCan()("orders.read") && shop !== null;
}

/** Everybody whom the website knows, also without an account. */
export function PeoplePage() {
  const names = usePageNames();
  const { accounts } = useSite();
  if (!accounts) return <NotFound />;
  return (
    <TeamViews operation="accounts.list" collection={null} loadingPage={{ title: names.people }}>
      {(team) => <People team={team} accounts={accounts} />}
    </TeamViews>
  );
}

/** The list as the parts for collections see it, with the site's own fields and those of Pakshi. */
function useList({ fields, filters }: Accounts) {
  const { languages } = useSite();
  const seesOrders = useSeesOrders();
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
      [inGroup]: { kind: "select", options: [] },
      [hasBought]: { kind: "boolean" },
    },
    filters: [
      ...filters,
      "name",
      "hasAccount",
      "language",
      "createdAt",
      inGroup,
      ...(seesOrders ? [hasBought] : []),
    ],
  } as const satisfies Parameters<typeof stillThere>[1] &
    Parameters<typeof useFieldColumns>[0]["collection"];
}

function useFilters({ join, fields, filters }: Accounts): readonly Filter[] {
  const text = useWords(words);
  const textOfGroups = useWords(ofGroups);
  const seesOrders = useSeesOrders();
  const groups = useGroups();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const hasLanguages = useHasLanguages();
  const { past } = usePeriods();
  // Only whoever may give access can look through what a field points at.
  const canSearch = useCan()("people.edit");
  const own = useFieldFilters({ name: "accounts", fields, filters }, "accounts");
  return [
    ...(seesOrders
      ? [
          {
            name: hasBought,
            label: text.orders,
            kind: "choice",
            takesOne: true,
            choices: [{ value: "true", label: text.hasBought }],
          } as const,
        ]
      : []),
    ...(groups.length
      ? [
          {
            name: inGroup,
            label: textOfGroups.groups,
            kind: "choice",
            choices: groups.map(({ id: value, name: label }) => ({ value, label })),
          } as const,
        ]
      : []),
    ...(join === null
      ? []
      : [
          {
            name: "hasAccount",
            label: text.account,
            kind: "choice",
            takesOne: true,
            choices: [
              { value: "true", label: text.hasOne },
              { value: "false", label: text.hasNone },
            ],
          } as const,
        ]),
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

/** How many orders each of these people has, and when the last one came. */
function useOrdersOf(people: readonly string[]) {
  const isAsked = useSeesOrders() && people.length > 0;
  const { data = [] } = useQuery({
    ...ask("orders.of_people", { people }),
    enabled: isAsked,
    placeholderData: keepPreviousData,
  });
  return new Map(data.map((one) => [one.person, one]));
}

function People({ accounts, team }: { accounts: Accounts; team: TeamViews }) {
  const text = useWords(words);
  const textOfGroups = useWords(ofGroups);
  const { join } = accounts;
  const domains = join && domainsIn(join);
  const names = usePageNames();
  const newOne = useNewOne();
  const { moment, number } = useFormat();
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
  const { lists, openOf, savingOf } = useTeamViews({
    team,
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
  const asked = askedOf(open, view);
  const { cursor, pages, chosenIn, position } = useListPages("accounts", view, asked);
  const shown = {
    enabled: !open.isBroken,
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
  const seesOrders = useSeesOrders();
  const ordersOf = useOrdersOf(rows?.map(({ id }) => id) ?? []);
  const columns: readonly Column<Row>[] = [
    ...(join === "app"
      ? [{ name: "userId", label: text.userId, cell: ({ userId }: Row) => userId }]
      : []),
    { name: "email", label: text.email, onPhone: "below", cell: ({ email }) => email },
    {
      name: "phone",
      label: text.phone,
      onPhone: "below",
      cell: ({ phone }) => phone && <bdi dir="ltr">{phone}</bdi>,
    },
    ...(seesOrders
      ? [
          {
            name: "orders",
            label: text.orders,
            isNumber: true,
            onPhone: "hidden",
            cell: ({ id }: Row) => {
              const count = ordersOf.get(id)?.orders;
              return count !== undefined && number(count);
            },
          } as const,
          {
            name: "lastOrder",
            label: text.lastOrder,
            onPhone: "beside",
            cell: ({ id }: Row) => {
              const last = ordersOf.get(id)?.last;
              return last !== undefined && moment(last);
            },
          } as const,
        ]
      : []),
    ...(filters.some(({ name }) => name === inGroup)
      ? [
          {
            name: "groups",
            label: textOfGroups.groups,
            onPhone: "below",
            cell: ({ groups }: Row) => groups.map(({ name }) => name).join(", "),
          } as const,
        ]
      : []),
    ...ofFields.columns.map((column) => ({
      ...column,
      onPhone: "hidden" as const,
      cell: (row: Row) => column.cell({ ...row, title: nameOfPerson(row) }),
    })),
    ...(join === null
      ? []
      : [
          {
            name: "hasAccount",
            label: text.account,
            onPhone: "hidden",
            cell: ({ hasAccount, blockedAt }: Row) =>
              blockedAt !== null ? text.isBlocked : hasAccount ? text.hasOne : text.hasNone,
          } as const,
        ]),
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
      onPhone: seesOrders ? "hidden" : "beside",
      cell: ({ createdAt }) => moment(createdAt),
    },
  ];
  const address = withKnownColumns(asks, columns);
  useKeepWay(position, address, query.isPlaceholderData ? undefined : rows?.map(({ id }) => id));

  const show = (next: ListView) => {
    whileHere(() =>
      navigate({ to: "/people", search: toAddress(next), replace: true, resetScroll: false }),
    );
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
  });
  return (
    <Page
      title={names.people}
      {...(canEdit && join !== "app" && { mainAction: add })}
      actions={[
        {
          label: textOfGroups.groups,
          icon: <Users aria-hidden />,
          link: <Link to="/people/groups" />,
        },
      ]}
    >
      <LostFilters asked={search} known={wanted} />
      <DataTable
        label={names.people}
        rows={rows}
        total={total}
        seen={seen}
        title={{
          name: "name",
          label: text.name,
          isSortable: true,
          textOf: nameOfPerson,
          linkTo: ({ id }) => <Link to="/people/$id" params={{ id }} />,
        }}
        columns={columns}
        filters={filters}
        search={join === "app" ? text.searchApp : text.search}
        chosenIn={chosenIn}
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
            : join === null
              ? text.noneWhyShop
              : join === "app"
                ? text.noneWhyApp
                : join === "invited"
                  ? text.noneWhyInvited
                  : text.noneWhy,
          ...(canEdit && join !== "app" && { action: add }),
        }}
      />
      {many.dialog}
    </Page>
  );
}
