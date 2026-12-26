import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import * as z from "zod/mini";

import { Segments } from "../../components/choices.tsx";
import { Empty } from "../../components/states.tsx";
import { formatRecent } from "../../format/dates.ts";
import { useWords } from "../../i18n/words.ts";
import { ListPage } from "../../listing/list-page.tsx";
import { Table, type Column } from "../../listing/table.tsx";
import type { ListView } from "../../listing/view.ts";
import { useMoney } from "../../money/names.ts";
import { words as ofMoney } from "../../money/words.ts";
import { NoteMark } from "../../notes/notes.tsx";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { useClock } from "../../shell/site.ts";
import { ordersQuery, useOrderCounts, type ListedOrder } from "../data.ts";
import { useThings } from "../things.ts";
import { OrderMark } from "./order-mark.tsx";
import { PrintSlips } from "./print-slips.tsx";
import { OrderTabs } from "./tabs.tsx";

const route = getRouteApi("/studio/shop/orders");
const shows = ["to_send", "to_collect", "unpaid", "sent", "all"] as const;
const Show = z.catch(z.optional(z.enum(shows)), undefined);

export function OrdersPage() {
  const { t } = useTranslation();
  const names = usePageNames();
  const clock = useClock();
  const can = useCan();
  const ofPayments = useWords(ofMoney);
  const money = useMoney();
  const describe = useThings();
  const navigate = useNavigate();
  const counts = useOrderCounts();
  const view = route.useSearch();
  // Whoever looks for one order doesn't know in which state it is.
  const show = Show.parse(view.show) ?? (view.q ? "all" : "to_send");
  const query = useInfiniteQuery(ordersQuery({ search: view.q ?? null, show }));
  const orders = query.data ?? [];
  const onView = (change: Partial<ListView>) => {
    navigate({ to: "/shop/orders", search: { ...view, ...change }, replace: true }).catch(
      reportError,
    );
  };
  const state: Column<ListedOrder> = {
    name: "status",
    label: ofPayments.state,
    isSortable: false,
    cell: ({ status }) => <OrderMark status={status} />,
  };
  return (
    <ListPage
      title={names.orders}
      actions={
        (show === "to_send" || show === "to_collect") &&
        orders.length > 0 && <PrintSlips orders={orders} />
      }
      intro={<OrderTabs />}
      tabs={
        <Segments
          label={t("listing.show")}
          value={show}
          onChange={(next) => onView({ show: next })}
          options={shows
            // Many shops send everything, and nobody ever collects there.
            .filter((one) => one !== "to_collect" || one === show || Boolean(counts?.toCollect))
            .map((value) => ({
              value,
              label: t(`orders.show.${value}`),
              count:
                (value === "to_send" && counts?.toSend) ||
                (value === "to_collect" && counts?.toCollect) ||
                undefined,
            }))}
        />
      }
      view={view}
      onView={onView}
      query={query}
      isEmpty={orders.length === 0}
      isPart
      empty={<Nothing show={show} />}
    >
      <Table
        label={names.orders}
        rows={orders}
        titleOf={({ number, buyer }) => [number, buyer.name].filter(Boolean).join(" ")}
        title={{ name: "number", label: t("orders.order"), isSortable: false }}
        linkTo={({ id }) => ({ to: "/shop/orders/$id", params: { id } })}
        columns={[
          ...(show === "to_send" ? [] : [state]),
          {
            name: "things",
            label: t("orders.things"),
            isSortable: false,
            cell: ({ things, hasNotes }) => (
              <span className="flex flex-wrap gap-x-3">
                {describe(things)}
                {hasNotes && <NoteMark />}
              </span>
            ),
          },
          {
            name: "delivery",
            label: t("orders.delivery"),
            isSortable: false,
            cell: ({ delivery }) => delivery,
          },
          {
            name: "at",
            label: ofPayments.when,
            isSortable: false,
            cell: ({ at }) => (
              <span className="text-muted-foreground">{formatRecent(at, clock)}</span>
            ),
          },
          ...(can("payments.read")
            ? [
                {
                  name: "total",
                  label: t("orders.total"),
                  isSortable: false,
                  isNumber: true,
                  cell: ({ total }: ListedOrder) => money(total),
                },
              ]
            : []),
        ]}
        view={view}
        onView={onView}
      />
    </ListPage>
  );
}

function Nothing({ show }: { show: (typeof shows)[number] }) {
  const { t } = useTranslation();
  return show === "to_send" ? (
    <Empty title={t("orders.nothingToPack")} help={t("orders.nothingToPackHelp")} />
  ) : (
    <Empty title={t("orders.none")} />
  );
}
