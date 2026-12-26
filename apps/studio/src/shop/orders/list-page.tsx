import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import * as z from "zod/mini";

import { ask } from "../../api.ts";
import { Segments } from "../../components/choices.tsx";
import { Empty, Notice } from "../../components/states.tsx";
import { linkClass } from "../../fields/show.tsx";
import { formatRecent } from "../../format/dates.ts";
import { useWords } from "../../i18n/words.ts";
import { ListPage } from "../../listing/list-page.tsx";
import { Table, type Column } from "../../listing/table.tsx";
import type { ListView } from "../../listing/view.ts";
import { useMoney } from "../../money/names.ts";
import { words as ofMoney } from "../../money/words.ts";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { useClock } from "../../shell/site.ts";
import { ordersQuery, useOrderCounts, type ListedOrder } from "../data.ts";
import { useThings } from "../things.ts";
import { OrderMark } from "./order-mark.tsx";
import { PrintSlips } from "./print-slips.tsx";
import { OrderTabs } from "./tabs.tsx";

const route = getRouteApi("/studio/shop/orders");
const shows = ["paid", "ready", "sent", "collected", "cancelled", "all"] as const;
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
  const show = Show.parse(view.show) ?? (view.q ? "all" : "paid");
  const query = useInfiniteQuery(
    ordersQuery({ search: view.q ?? "", status: show === "all" ? null : show }),
  );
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
      actions={show === "paid" && orders.length > 0 && <PrintSlips orders={orders} />}
      intro={
        <>
          <OrderTabs />
          <OnTheirWay />
        </>
      }
      tabs={
        <Segments
          label={t("listing.show")}
          value={show}
          onChange={(next) => onView({ show: next })}
          options={shows
            // Many shops send everything, and nobody ever collects there.
            .filter(
              (one) =>
                (one !== "ready" && one !== "collected") || one === show || Boolean(counts?.[one]),
            )
            .map((value) => ({
              value,
              label: value === "all" ? t("listing.all") : t(`orders.status.${value}`),
              count:
                value === "paid" || value === "ready" ? counts?.[value] || undefined : undefined,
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
        titleOf={({ number, buyer }) => `${number} ${buyer.name}`}
        title={{ name: "number", label: t("orders.order"), isSortable: false }}
        linkTo={({ id }) => ({ to: "/shop/orders/$id", params: { id } })}
        columns={[
          ...(show === "all" ? [state] : []),
          {
            name: "things",
            label: t("orders.things"),
            isSortable: false,
            cell: ({ things }) => describe(things),
          },
          {
            name: "delivery",
            label: t("orders.delivery"),
            isSortable: false,
            cell: ({ delivery }) => delivery,
          },
          {
            name: "paidAt",
            label: ofPayments.when,
            isSortable: false,
            cell: ({ paidAt }) => (
              <span className="text-muted-foreground">{formatRecent(paidAt, clock)}</span>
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
  return show === "paid" ? (
    <Empty title={t("orders.nothingToPack")} help={t("orders.nothingToPackHelp")} />
  ) : (
    <Empty title={t("orders.none")} />
  );
}

/** Orders whose bank takes its time. Nobody packs them yet, and people ask about them. */
function OnTheirWay() {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const processing = useOrderCounts()?.processing ?? 0;
  const { data } = useQuery({ ...ask("shop.awaited_orders", {}), enabled: processing > 0 });
  if (!processing || !data?.length) return null;
  const names = data.map(({ id, number, buyer, payment }) => {
    const name = `${number} ${buyer.name}`;
    return can("payments.read") ? (
      <Link key={id} to="/payments/$id" params={{ id: payment }} className={linkClass}>
        {name}
      </Link>
    ) : (
      name
    );
  });
  return (
    <div className="mb-5">
      <Notice>
        {t("orders.onTheirWay", { count: data.length })}{" "}
        {new Intl.ListFormat(i18n.language)
          .formatToParts(data.map((_, index) => String(index)))
          .map(({ type, value }) => (type === "element" ? names[Number(value)] : value))}
      </Notice>
    </div>
  );
}
