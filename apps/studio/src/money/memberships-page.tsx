import { DataTable, Page, type Column } from "@repo/ui";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";

import { api } from "../api.ts";
import { nameDay } from "../format/dates.ts";
import { useWords } from "../i18n/words.ts";
import { usePeriods } from "../lists/filters.ts";
import { LostFilters } from "../lists/lost-filters.tsx";
import { TeamViews } from "../lists/team-views.tsx";
import { useClock, useSite } from "../shell/site.ts";
import type { MembershipLine } from "./data.ts";
import { useManyMemberships } from "./many.ts";
import { MembershipMark } from "./marks.tsx";
import { words as ofMemberships } from "./membership-words.ts";
import { useBuyerName, useMoney } from "./names.ts";
import { MoneyTabs } from "./tabs.tsx";
import { useMoneyList } from "./use-list.ts";
import { words } from "./words.ts";

export function MembershipsPage() {
  const text = useWords(words);
  return (
    <Page title={text.memberships} tabs={<MoneyTabs />}>
      <TeamViews operation="money.memberships" collection={null}>
        {(team) => <Memberships team={team} />}
      </TeamViews>
    </Page>
  );
}

function Memberships({ team }: { team: TeamViews }) {
  const text = useWords(words);
  const own = useWords(ofMemberships);
  const clock = useClock();
  const money = useMoney();
  const nameOf = useBuyerName();
  const navigate = useNavigate();
  const { any } = usePeriods();
  const canSort = useSite().currencies.length === 1;
  const columns: readonly Column<MembershipLine>[] = [
    { name: "title", label: own.plan, isText: true, cell: ({ title }) => title },
    {
      name: "state",
      label: own.status,
      onPhone: "below",
      cell: (membership) => <MembershipMark membership={membership} />,
    },
    {
      name: "turn",
      label: own.turn,
      onPhone: "below",
      cell: ({ next, provider, state }) =>
        next ? own.turns[next.what](provider ?? "", state === "failing") : own.nobody,
    },
    {
      name: "paidUntil",
      label: own.paidUntil,
      onPhone: "hidden",
      cell: ({ paidUntil }) => nameDay(paidUntil, clock),
    },
    {
      name: "amount",
      label: own.price,
      isNumber: true,
      isSortable: canSort,
      onPhone: "beside",
      cell: ({ amount, every }) => text.every[every](money(amount)),
    },
  ];
  const search = getRouteApi("/studio/payments/memberships").useSearch();
  const list = <const Show extends keyof typeof own.lists>(show: Show) => ({
    id: show,
    show,
    name: own.lists[show],
    view: {},
  });
  const { table, known, show, asked } = useMoneyList({
    team,
    lists: [
      {
        ...list("attention"),
        empty: { title: own.nobodyWaits, text: own.nobodyWaitsWhy },
      },
      list("running"),
      list("stopped"),
      list("over"),
    ],
    opens: "running",
    everything: "running",
    filters: [
      {
        name: "every",
        label: text.renews,
        kind: "choice",
        choices: [
          { value: "week", label: text.perWeek },
          { value: "month", label: text.perMonth },
          { value: "quarter", label: text.perQuarter },
          { value: "year", label: text.perYear },
        ],
      },
      { name: "paidUntil", label: own.paidUntil, kind: "days", presets: any },
    ],
    fields: {
      every: { kind: "select", options: ["week", "month", "quarter", "year"] },
      paidUntil: { kind: "datetime" },
    },
    columns,
    read: (input, options) => api.call("money.memberships", input, options),
    search,
    onAddress: (address) =>
      navigate({ to: "/payments/memberships", search: address, replace: true, resetScroll: false }),
  });
  const many = useManyMemberships(asked);
  return (
    <>
      <LostFilters asked={search} known={known} />
      <DataTable
        label={text.memberships}
        title={{
          name: "buyer",
          label: own.buyer,
          textOf: ({ buyer }) => nameOf(buyer),
          saysMore: ({ title, amount }) => [title, money(amount)].join(", "),
          linkTo: ({ id }) => <Link to="/payments/memberships/$id" params={{ id }} />,
        }}
        search={text.searchMemberships}
        {...table}
        {...(show !== "over" && many)}
        empty={{ title: text.membershipsNone, text: text.membershipsNoneWhy }}
      />
    </>
  );
}
