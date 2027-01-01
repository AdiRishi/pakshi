import {
  DataTable,
  Loaded,
  Mark,
  toast,
  useFormat,
  useUi,
  type Column,
  type Selected,
  type Tone,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { PackageCheck, Plus, Printer, Send } from "lucide-react";

import { api, ask, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { searchPeople, usePeriods } from "../../lists/filters.ts";
import { LostFilters } from "../../lists/lost-filters.tsx";
import { readSelected } from "../../lists/read-selected.ts";
import { TeamViews } from "../../lists/team-views.tsx";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useMoney } from "../../money/names.ts";
import { useMoneyList } from "../../money/use-list.ts";
import { NoteMark } from "../../notes/notes.tsx";
import { useCan } from "../../shell/me.ts";
import { useMayOpen, usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { LabelMark } from "../couriers/label-mark.tsx";
import { type ListedOrder, useBuyerContacts } from "../data.ts";
import { words as draftWords } from "../drafts/words.ts";
import { useThings } from "../things.ts";
import { JustDoneNotice } from "./just-done.tsx";
import { OrderMark, OrderPaymentMark, QueueStep } from "./order-mark.tsx";
import { toParcel } from "./parcels.ts";
import { progressWords } from "./progress-words.ts";
import { useSlips } from "./slips.tsx";
import { OrderTabs } from "./tabs.tsx";
import { inTurns } from "./turns.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

const mostAtOnce = 500;

const draftTones: Record<NonNullable<ListedOrder["draftState"]>, Tone> = {
  held: "good",
  expired: "neutral",
  submitted: "waiting",
  checking: "waiting",
};

const statuses = [
  "to_send",
  "to_collect",
  "ready",
  "part_sent",
  "started",
  "unpaid",
  "sent",
  "not_delivered",
  "delivered",
  "collected",
  "cancelled",
] as const;

const { useSearch } = getRouteApi("/studio/orders/");

export function OrdersPage() {
  const names = usePageNames();
  const canEdit = useMayOpen()("/orders/drafts/new");
  const text = useWords(draftWords);
  const query = useQuery({ ...ask("orders.waiting", {}), refetchInterval: 60_000 });
  return (
    <Page
      title={names.orders}
      tabs={<OrderTabs />}
      mainAction={
        canEdit
          ? {
              label: text.draft,
              icon: <Plus aria-hidden />,
              link: <Link to="/orders/drafts/new" />,
            }
          : undefined
      }
    >
      <Loaded from={query}>
        {(waiting) => (
          <TeamViews operation="orders.list" collection={null}>
            {(team) => <Orders waiting={waiting} team={team} />}
          </TeamViews>
        )}
      </Loaded>
    </Page>
  );
}

interface OrdersProps {
  team: TeamViews;
  waiting: Answer<"orders.waiting">;
}

function useOrders(columns: readonly Column<ListedOrder>[], { waiting, team }: OrdersProps) {
  const text = useWords(words);
  const { past } = usePeriods();
  const navigate = useNavigate();
  const search = useSearch();
  const { shop } = useSite();
  const can = useCan();
  const waitingList = waiting.toSend > 0 ? "to_send" : waiting.toCollect > 0 ? "to_collect" : "all";
  const drafts = useMayOpen()("/orders/drafts/new");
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
  // Mostly every parcel arrives.
  const decides = waiting.toDecide > 0 || search.list === "to_decide";
  const collects = waiting.toCollect > 0 || search.list === "to_collect";
  const money = useMoneyList({
    team,
    lists: [
      list("to_send", waiting.toSend),
      ...(waiting.returns || search.list === "returns" ? [list("returns", waiting.returns)] : []),
      ...(decides ? [list("to_decide", waiting.toDecide)] : []),
      ...(collects ? [list("to_collect", waiting.toCollect)] : []),
      ...(drafts ? [list("drafts")] : []),
      list("unpaid"),
      list("sent"),
      list("all"),
    ],
    opens: search.q || !can("orders.fulfil") ? "all" : waitingList,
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
    onAddress: (address) =>
      navigate({ to: "/orders", search: address, replace: true, resetScroll: false }),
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
  const client = useQueryClient();
  const { explain } = useUi();
  const contacts = useBuyerContacts();
  const draft = useWords(draftWords);
  const progress = useWords(progressWords);
  const titleOf = ({ number, buyer }: ListedOrder) =>
    [number, buyer.name || buyer.email].filter(Boolean).join(" ") || text.withoutNumber;
  const columns: readonly Column<ListedOrder>[] = [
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
            name: "payment",
            label: text.payment,
            onPhone: "below",
            cell: (order: ListedOrder) => show !== "drafts" && <OrderPaymentMark order={order} />,
          } as const,
        ]
      : []),
    {
      name: "status",
      label: progress.delivery,
      onPhone: "below",
      cell: (order) => (
        <span className="inline-flex flex-wrap gap-x-3">
          {order.draftState ? (
            <Mark tone={draftTones[order.draftState]}>{draft.state[order.draftState]}</Mark>
          ) : (
            <OrderMark order={order} />
          )}
          <LabelMark order={order} />
          {order.hasNotes && <NoteMark />}
        </span>
      ),
    },
    {
      name: "next",
      label: progress.step,
      onPhone: "below",
      cell: (order) => <QueueStep order={order} draft={show === "drafts"} />,
    },
    {
      name: "things",
      label: text.items,
      isText: true,
      onPhone: "below",
      cell: ({ things }) => describe(things),
    },
    { name: "town", label: text.town, isExtra: true, onPhone: "hidden", cell: ({ town }) => town },
    {
      name: "delivery",
      isExtra: true,
      label: text.delivery,
      onPhone: "below",
      cell: ({ delivery }) => delivery,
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
  const { table, known, search, show, asked } = useOrders(columns, props);

  const markDelivered = async (chosen: readonly ListedOrder[]) => {
    const wanted = chosen.filter(({ status }) => status === "sent");
    const failed = await inTurns(wanted, ({ id, revision }) =>
      api.call("orders.mark_delivered", { id, revision }),
    );
    await refreshShopAndMoney(client);
    const count = wanted.length - failed.size;
    if (count > 0) toast.success(text.areDelivered(count, write(count)));
    const others = chosen.length - wanted.length;
    if (others > 0) toast.warning(text.areOthers(others, write(others)));
    for (const [order, why] of failed) toast.error(`${nameOf(order)}: ${explain(why)}`);
  };

  const bulkActions = (selected: Selected) => {
    const withOrders = async (work: (orders: readonly ListedOrder[]) => Promise<void>) => {
      const orders = await readSelected(selected, (page) =>
        api.call("orders.list", { ...asked, ...page }),
      );
      if (!orders) {
        selected.clear();
        toast.warning(text.selectionChanged);
        await refreshShopAndMoney(client);
        return;
      }
      await work(orders);
    };
    const print = {
      label: text.printSlips,
      icon: <Printer aria-hidden />,
      onAction: () =>
        withOrders((orders) =>
          slips.print(
            selected.selection.kind === "rows"
              ? selected.selection.ids
              : orders.map(({ id }) => id),
          ),
        ),
    };
    const send = {
      label: text.sendMany(write(selected.count)),
      icon: <Send aria-hidden />,
      onAction: () =>
        withOrders((orders) =>
          navigate({ to: "/orders/send", state: { parcels: orders.map(toParcel) } }),
        ),
    };
    const delivered = {
      label: text.markDelivered(write(selected.count)),
      icon: <PackageCheck aria-hidden />,
      onAction: () =>
        withOrders(async (orders) => {
          selected.clear();
          await markDelivered(orders);
        }),
    };
    if (show === "to_send") return [print, send];
    return show === "sent" ? [print, delivered] : [print];
  };
  return (
    <>
      <JustDoneNotice />
      <LostFilters asked={search} known={known} />
      <DataTable
        label={names.orders}
        title={{
          name: "number",
          label: text.number,
          textOf: titleOf,
          saysMore: ({ things, at }) => [describe(things), moment(at)].join(", "),
          linkTo: (order) =>
            order.draftState ? (
              <Link to="/orders/drafts/$id" params={{ id: order.id }} />
            ) : (
              <Link to="/orders/$order" params={{ order: nameOf(order) }} />
            ),
        }}
        search={contacts ? text.search : text.searchNumber}
        {...table}
        revisionOf={(order) => order.revision}
        {...(can("orders.fulfil") &&
          show !== "unpaid" &&
          show !== "drafts" && { bulkActions, mostAtOnce })}
        empty={{ title: text.noOrders, text: text.noOrdersWhy }}
      />
      {slips.printout}
    </>
  );
}
