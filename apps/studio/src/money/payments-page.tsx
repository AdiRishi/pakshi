import { DataTable, Page, useFormat, type Column } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { usePeriods } from "../lists/filters.ts";
import { LostFilters } from "../lists/lost-filters.tsx";
import { TeamViews } from "../lists/team-views.tsx";
import { usePageNames } from "../shell/menu.tsx";
import { useSite } from "../shell/site.ts";
import { AllAlerts } from "./alerts.tsx";
import { ChoosePeriod } from "./bookkeeper.tsx";
import { useAskForMoney } from "./by-hand/ask.tsx";
import { words as byHand } from "./by-hand/words.ts";
import { unresolvedQuery, type PaymentLine } from "./data.ts";
import { CannotPay } from "./getting-paid.tsx";
import { useManyBills } from "./many.ts";
import { PaymentMark } from "./marks.tsx";
import { useBuyerName, useMoney } from "./names.ts";
import { MoneyTabs } from "./tabs.tsx";
import { useMoneyList } from "./use-list.ts";
import { words } from "./words.ts";

/** Those that people look for. A bill that nobody began to pay is in a list of its own. */
const standings = ["paid", "open", "processing", "refunded", "failed", "cancelled"] as const;
const ways = ["online", "cash", "transfer", "other"] as const;

function usePayments(columns: readonly Column<PaymentLine>[], team: TeamViews) {
  const text = useWords(words);
  const { ways: named } = useWords(byHand);
  const { past } = usePeriods();
  const { data: unresolved } = useQuery(unresolvedQuery);
  const navigate = useNavigate();
  const search = getRouteApi("/studio/payments/").useSearch();
  const list = <const Show extends string>(show: Show & keyof typeof text.lists) => ({
    id: show,
    show,
    name: text.lists[show],
    view: {},
  });
  const money = useMoneyList({
    team,
    lists: [
      list("all"),
      {
        ...list("unresolved"),
        count: unresolved?.total ?? undefined,
        empty: { title: text.listDone.unresolved },
      },
      { ...list("bills"), empty: { title: text.listDone.bills } },
      { ...list("failed"), empty: { title: text.listDone.failed } },
      list("refunded"),
      { ...list("disputed"), empty: { title: text.listDone.disputed } },
    ],
    filters: [
      { name: "at", label: text.when, kind: "days", presets: past },
      {
        name: "standing",
        label: text.state,
        kind: "choice",
        choices: standings.map((value) => ({ value, label: text.standing[value] })),
      },
      {
        name: "way",
        label: text.way,
        kind: "choice",
        choices: ways.map((value) => ({
          value,
          label: value === "online" ? text.online : named[value],
        })),
      },
    ],
    fields: {
      at: { kind: "datetime" },
      standing: { kind: "select", options: standings },
      way: { kind: "select", options: ways },
    },
    columns,
    read: (input, options) => api.call("money.payments", input, options),
    search,
    onAddress: (address) =>
      navigate({ to: "/payments", search: address, replace: true, resetScroll: false }),
  });
  return { ...money, search };
}

export function PaymentsPage() {
  const names = usePageNames();
  return (
    <TeamViews
      operation="money.payments"
      collection={null}
      loadingPage={{ title: names.payments, tabs: <MoneyTabs /> }}
    >
      {(team) => <Payments team={team} />}
    </TeamViews>
  );
}

function Payments({ team }: { team: TeamViews }) {
  const text = useWords(words);
  const names = usePageNames();
  const { moment } = useFormat();
  const money = useMoney();
  const nameOf = useBuyerName();
  const [isChoosing, setIsChoosing] = useState(false);
  const asking = useAskForMoney();
  const canSort = useSite().currencies.length === 1;
  const columns: readonly Column<PaymentLine>[] = [
    { name: "title", label: text.what, isText: true, cell: ({ title }) => title },
    {
      name: "standing",
      label: text.state,
      onPhone: "below",
      cell: (payment) => <PaymentMark payment={payment} />,
    },
    {
      name: "amount",
      label: text.amount,
      isNumber: true,
      isSortable: canSort,
      onPhone: "beside",
      cell: ({ amount }) => money(amount),
    },
    {
      name: "at",
      label: text.when,
      isSortable: true,
      onPhone: "below",
      cell: ({ at }) => moment(at),
    },
  ];
  const { table, known, search, show, asked } = usePayments(columns, team);
  const bills = useManyBills(asked);
  return (
    <Page
      title={names.payments}
      actions={[
        {
          label: text.file,
          icon: <Download aria-hidden />,
          onAction: () => setIsChoosing(true),
        },
      ]}
      {...(asking.action && { mainAction: asking.action })}
      tabs={<MoneyTabs />}
    >
      <div className="grid gap-4 empty:hidden">
        <CannotPay />
        <AllAlerts />
      </div>
      <LostFilters asked={search} known={known} />
      <DataTable
        label={names.payments}
        title={{
          name: "buyer",
          label: text.who,
          textOf: ({ buyer }) => nameOf(buyer),
          saysMore: ({ title, amount, at }) => [title, money(amount), moment(at)].join(", "),
          linkTo: ({ id }) => <Link to="/payments/$id" params={{ id }} />,
        }}
        search={text.search}
        {...table}
        {...(show === "bills" && bills)}
        empty={{ title: text.none, text: text.noneWhy }}
      />
      {isChoosing && <ChoosePeriod onClose={() => setIsChoosing(false)} />}
      {asking.dialog}
    </Page>
  );
}
