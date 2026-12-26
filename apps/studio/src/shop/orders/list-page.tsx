import { DataTable, useFormat, type Column, type Selected } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Printer, Send } from "lucide-react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { searchPeople, usePeriods } from "../../lists/filters.ts";
import { LostFilters } from "../../lists/lost-filters.tsx";
import { useMoney } from "../../money/names.ts";
import { useMoneyList } from "../../money/use-list.ts";
import { NoteMark } from "../../notes/notes.tsx";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import type { ListedOrder } from "../data.ts";
import { useThings } from "../things.ts";
import { mostAtOnce, readChosen } from "./chosen.ts";
import { JustDoneNotice } from "./just-done.tsx";
import { OrderMark } from "./order-mark.tsx";
import { toParcel } from "./parcels.ts";
import { useSlips } from "./slips.tsx";
import { OrderTabs } from "./tabs.tsx";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

const statuses = [
  "to_send",
  "to_collect",
  "ready",
  "part_sent",
  "started",
  "unpaid",
  "sent",
  "collected",
  "cancelled",
] as const;

const { useSearch } = getRouteApi("/studio/orders/");

export function OrdersPage() {
  const names = usePageNames();
  const search = useSearch();
  const canSend = useCan()("orders.fulfil");
  const { data: waiting } = useQuery({ ...ask("orders.waiting", {}), refetchInterval: 60_000 });
  // Which list opens depends on what waits, and another one a moment later would confuse.
  if (!waiting)
    return (
      <Page title={names.orders} tabs={<OrderTabs />}>
        {null}
      </Page>
    );
  const { toSend, toCollect } = waiting;
  const opens =
    search.q || !canSend ? "all" : toSend > 0 ? "to_send" : toCollect > 0 ? "to_collect" : "all";
  return <Orders waiting={waiting} opens={opens} />;
}

interface OrdersProps {
  waiting: { readonly toSend: number; readonly toCollect: number };
  opens: "to_send" | "to_collect" | "all";
}

function useOrders(columns: readonly Column<ListedOrder>[], { waiting, opens }: OrdersProps) {
  const text = useWords(words);
  const { past } = usePeriods();
  const navigate = useNavigate();
  const search = useSearch();
  const { shop } = useSite();
  const can = useCan();
  const seesMoney = can("payments.read");
  const seesPeople = can("people.read");
  const list = <const Show extends keyof typeof text.lists>(show: Show, count = 0) => ({
    id: show,
    show,
    name: text.lists[show],
    view: {},
    empty: { title: text.none[show] },
    ...(count > 0 && { count }),
  });
  // Many shops send everything, and nobody ever collects there.
  const collects = waiting.toCollect > 0 || search.list === "to_collect";
  const money = useMoneyList({
    operation: "orders.list",
    lists: [
      list("to_send", waiting.toSend),
      ...(collects ? [list("to_collect", waiting.toCollect)] : []),
      list("unpaid"),
      list("sent"),
      list("all"),
    ],
    opens,
    everything: "all",
    currencies: seesMoney && shop ? [shop.currency] : [],
    nameOf,
    filters: [
      { name: "at", label: text.when, kind: "days", presets: past },
      {
        name: "status",
        label: text.state,
        kind: "choice",
        choices: statuses.map((value) => ({ value, label: text.status[value] })),
      },
      ...(seesPeople
        ? [{ name: "person", label: text.buyer, kind: "pick", search: searchPeople } as const]
        : []),
    ],
    fields: {
      at: { kind: "datetime" },
      status: { kind: "select", options: statuses },
      person: { kind: "reference", to: "accounts" },
    },
    columns,
    read: (input, options) => api.call("orders.list", input, options),
    search,
    onAddress: (address) => navigate({ to: "/orders", search: address, replace: true }),
  });
  return { ...money, search };
}

function Orders(props: OrdersProps) {
  const text = useWords(words);
  const names = usePageNames();
  const { moment, number: write } = useFormat();
  const money = useMoney();
  const describe = useThings();
  const navigate = useNavigate();
  const can = useCan();
  const slips = useSlips();
  const titleOf = ({ number, buyer }: ListedOrder) =>
    [number, buyer.name || buyer.email].filter(Boolean).join(" ");
  const columns: readonly Column<ListedOrder>[] = [
    {
      name: "status",
      label: text.state,
      onPhone: "below",
      cell: (order) => (
        <span className="inline-flex flex-wrap gap-x-3">
          <OrderMark order={order} />
          {order.hasNotes && <NoteMark />}
        </span>
      ),
    },
    {
      name: "things",
      label: text.items,
      isText: true,
      onPhone: "below",
      cell: ({ things }) => describe(things),
    },
    { name: "town", label: text.town, onPhone: "below", cell: ({ town }) => town },
    {
      name: "delivery",
      label: text.delivery,
      onPhone: "below",
      cell: ({ delivery }) => delivery,
    },
    {
      name: "at",
      label: text.when,
      isSortable: true,
      onPhone: "hidden",
      cell: ({ at }) => moment(at),
    },
    ...(can("payments.read")
      ? [
          {
            name: "amount",
            label: text.total,
            isNumber: true,
            isSortable: true,
            onPhone: "beside",
            cell: ({ total }: ListedOrder) => money(total),
          } as const,
        ]
      : []),
  ];
  const { table, known, search, show, now } = useOrders(columns, props);

  const bulkActions = (selected: Selected) => {
    const choice = { ...selected, ...now };
    const print = {
      label: text.printSlips,
      icon: <Printer aria-hidden />,
      onAction: async () =>
        slips.print(
          selected.selection.kind === "rows"
            ? selected.selection.ids
            : (await readChosen(choice)).map(({ id }) => id),
        ),
    };
    const send = {
      label: text.sendMany(write(selected.count)),
      icon: <Send aria-hidden />,
      onAction: async () => {
        const parcels = (await readChosen(choice)).map(toParcel);
        await navigate({ to: "/orders/send", state: { parcels } });
      },
    };
    return show === "to_send" ? [print, send] : [print];
  };
  return (
    <Page title={names.orders} tabs={<OrderTabs />}>
      <div className="mb-4 empty:hidden">
        <JustDoneNotice />
      </div>
      <LostFilters asked={search} known={known} />
      <DataTable
        label={names.orders}
        title={{
          name: "number",
          label: text.number,
          textOf: titleOf,
          saysMore: ({ things, at }) => [describe(things), moment(at)].join(", "),
          linkTo: (order) => <Link to="/orders/$order" params={{ order: nameOf(order) }} />,
        }}
        search={text.search}
        {...table}
        {...(can("orders.fulfil") && show !== "unpaid" && { bulkActions, mostAtOnce })}
        empty={{ title: text.noOrders, text: text.noOrdersWhy }}
      />
      {slips.printout}
    </Page>
  );
}
