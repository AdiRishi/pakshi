import { StaffRefusal } from "@repo/staff-client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ask } from "../../api.ts";
import { buttonClass } from "../../components/button.tsx";
import { Mark } from "../../components/mark.tsx";
import { Loading, LoadFailed } from "../../components/states.tsx";
import { formatMoment } from "../../format/dates.ts";
import { Page } from "../../layout/page.tsx";
import { useMoney } from "../../money/words.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useClock, useSite } from "../../shell/site.ts";
import { ordersQuery, type Order } from "../data.ts";
import { statusTones } from "../words.ts";
import { Buyer } from "./buyer.tsx";
import { Corrections } from "./corrections.tsx";
import { History } from "./history.tsx";
import { NextStep } from "./next-step.tsx";
import { Paid } from "./paid.tsx";
import { Parcel } from "./parcel.tsx";

const route = getRouteApi("/studio/shop/orders/$id");

export function OrderPage() {
  const { t } = useTranslation();
  const { id } = route.useParams();
  const { shop } = useSite();
  const query = useQuery({ ...ask("shop.order", { id }), enabled: shop !== null });
  if (!shop) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OneOrder key={id} order={query.data} />;
  return (
    <Page title={t("menu.orders")} back={{ to: { to: "/shop/orders" }, label: t("menu.orders") }}>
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
  const clock = useClock();
  const money = useMoney();
  const { number, status, buyer, total, paidAt } = order;
  const queue = useQueue(order.id);
  return (
    <Page
      title={t("orders.title", { number })}
      back={{ to: { to: "/shop/orders" }, label: t("menu.orders") }}
      note={
        <span className="flex flex-wrap gap-x-5 gap-y-1">
          <Mark tone={statusTones[status]}>{t(`orders.status.${status}`)}</Mark>
          <span>{`${buyer.name}, ${money(total)}, ${formatMoment(paidAt, clock)}`}</span>
        </span>
      }
      actions={status === "paid" && queue.count > 1 && <Others {...queue} />}
    >
      <div className="grid gap-x-12 gap-y-9 lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr] lg:items-start">
        {(status === "paid" || status === "ready") && <Parcel order={order} />}
        <aside
          aria-label={t("actions.title")}
          className="grid gap-7 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        >
          <Buyer order={order} />
          <NextStep order={order} next={queue.next} />
          <Corrections order={order} />
        </aside>
        <div className="min-w-0 lg:col-start-1">
          <Paid order={order} />
          <History order={order} />
        </div>
      </div>
    </Page>
  );
}

/** Where an order stands among those that wait, and which one comes after it. */
function useQueue(id: string) {
  const { data = [] } = useInfiniteQuery(ordersQuery({ status: "paid", search: "" }));
  const at = data.findIndex((one) => one.id === id);
  return {
    count: data.length,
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
    <nav aria-label={t("orders.show.paid")} className="flex items-center gap-1">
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
      <span className="text-muted px-1">{t("orders.position", { at: at + 1, count })}</span>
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
