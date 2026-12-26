import { StaffRefusal } from "@repo/staff-client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { buttonClass } from "../../components/button.tsx";
import { Loading, LoadFailed, Notice } from "../../components/states.tsx";
import { formatMoment } from "../../format/dates.ts";
import { Page } from "../../layout/page.tsx";
import { useMoney } from "../../money/names.ts";
import { NewestNote } from "../../notes/notes.tsx";
import { usePageNames } from "../../shell/menu.tsx";
import { NotFound } from "../../shell/not-found.tsx";
import { useClock, useSite } from "../../shell/site.ts";
import { ordersQuery, useOrderCounts, type Order } from "../data.ts";
import { Bought } from "./bought.tsx";
import { Buyer } from "./buyer.tsx";
import { Corrections } from "./corrections.tsx";
import { History } from "./history.tsx";
import { NextStep } from "./next-step.tsx";
import { OrderMark } from "./order-mark.tsx";
import { Parcel } from "./parcel.tsx";

const route = getRouteApi("/studio/shop/orders/$id");

export function OrderPage() {
  const names = usePageNames();
  const { id } = route.useParams();
  const { shop } = useSite();
  const query = useQuery({ ...ask("orders.get", { order: id }), enabled: shop !== null });
  if (!shop) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OneOrder key={id} order={query.data} />;
  return (
    <Page title={names.orders} back={{ to: { to: "/shop/orders" }, label: names.orders }}>
      {query.error ? (
        <LoadFailed error={query.error} retry={() => query.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </Page>
  );
}

function OneOrder({ order }: { order: Order }) {
  const { t } = useTranslation();
  const names = usePageNames();
  const clock = useClock();
  const money = useMoney();
  const { number, status, buyer, total, at } = order;
  const isHere = status === "to_send" || status === "to_collect" || status === "ready";
  const queue = useQueue(order.id);
  return (
    <Page
      title={number === null ? t("orders.withoutNumber") : t("orders.title", { number })}
      back={{ to: { to: "/shop/orders" }, label: names.orders }}
      note={
        <span className="flex flex-wrap gap-x-5 gap-y-1">
          <OrderMark status={status} />
          <span>
            {[buyer.name, money(total), formatMoment(at, clock)].filter(Boolean).join(", ")}
          </span>
        </span>
      }
      actions={status === "to_send" && queue.count > 1 && <Others {...queue} />}
    >
      {order.refundProblems.map((words) => (
        <div key={words} className="mb-6">
          <Notice tone="attention">{words}</Notice>
        </div>
      ))}
      {isHere && (
        <div className="mb-6 empty:hidden">
          <NewestNote about={{ kind: "order", collection: null, id: order.id }} />
        </div>
      )}
      <div className="grid gap-x-12 gap-y-9 lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr] lg:items-start">
        {isHere && <Parcel order={order} />}
        <aside
          aria-label={t("actions.title")}
          className="grid gap-7 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        >
          <Buyer order={order} />
          <NextStep order={order} next={queue.next} />
          <Corrections order={order} />
        </aside>
        <div className="min-w-0 lg:col-start-1">
          <Bought order={order} />
          <History order={order} />
        </div>
      </div>
    </Page>
  );
}

/** Where an order stands among those that wait, and which one comes after it. */
function useQueue(id: string) {
  const { data = [] } = useInfiniteQuery(ordersQuery({ show: "to_send", search: null }));
  const count = useOrderCounts()?.toSend ?? data.length;
  const at = data.findIndex((one) => one.id === id);
  return {
    count,
    at,
    before: data[at - 1]?.id,
    /** Behind the last one, whoever was left out before comes again. */
    next: (data[at + 1] ?? data.find((one) => one.id !== id))?.id,
  };
}
export type Queue = ReturnType<typeof useQueue>;

/** The way through all orders that wait, without the list in between. */
function Others({ count, at, before, next }: Queue) {
  const { t } = useTranslation();
  const iconClass = buttonClass({ variant: "quiet", iconOnly: true });
  return (
    <nav aria-label={t("orders.show.to_send")} className="flex items-center gap-1">
      {before && (
        <Link
          to="/shop/orders/$id"
          params={{ id: before }}
          className={iconClass}
          aria-label={t("orders.before")}
          title={t("orders.before")}
        >
          <ArrowLeft aria-hidden />
        </Link>
      )}
      {/* The list has loaded the oldest ones, and this can be a later one. */}
      {at >= 0 && (
        <span className="text-muted-foreground px-1">
          {t("orders.position", { at: at + 1, count })}
        </span>
      )}
      {next && (
        <Link
          to="/shop/orders/$id"
          params={{ id: next }}
          className={iconClass}
          aria-label={t("orders.after")}
          title={t("orders.after")}
        >
          <ArrowRight aria-hidden />
        </Link>
      )}
    </nav>
  );
}
