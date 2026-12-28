import { DataTable, Page, type Column } from "@repo/ui";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { usePeriods } from "../lists/filters.ts";
import { LostFilters } from "../lists/lost-filters.tsx";
import { TeamViews } from "../lists/team-views.tsx";
import { useSite } from "../shell/site.ts";
import type { MembershipLine } from "./data.ts";
import { useManyMemberships } from "./many.ts";
import { MembershipMark } from "./marks.tsx";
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
  const money = useMoney();
  const nameOf = useBuyerName();
  const navigate = useNavigate();
  const { any } = usePeriods();
  const canSort = useSite().currencies.length === 1;
  const columns: readonly Column<MembershipLine>[] = [
    { name: "title", label: text.what, isText: true, cell: ({ title }) => title },
    {
      name: "state",
      label: text.comesNext,
      onPhone: "below",
      cell: (membership) => <MembershipMark membership={membership} />,
    },
    {
      name: "amount",
      label: text.price,
      isNumber: true,
      isSortable: canSort,
      onPhone: "beside",
      cell: ({ amount, every }) => text.every[every](money(amount)),
    },
  ];
  const search = getRouteApi("/studio/payments/memberships").useSearch();
  const list = <const Show extends keyof typeof text.membershipLists>(show: Show) => ({
    id: show,
    show,
    name: text.membershipLists[show],
    view: {},
  });
  const { table, known, show, asked } = useMoneyList({
    team,
    lists: [list("running"), list("failing"), list("stopped"), list("over")],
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
      { name: "paidUntil", label: text.paidUntil, kind: "days", presets: any },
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
          label: text.who,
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
