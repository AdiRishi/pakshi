import type { OrderStatus } from "@pakshi/staff";
import { Link, Outlet, useNavigate, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { Store, Truck } from "lucide-react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { SearchInput, useSearchInput } from "../components/search-box.tsx";
import { Select } from "../components/select.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { formatDay, formatMoment, formatTime } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { formatMoney } from "../money.ts";
import { useOrders, useOrderSearch, type OrderItem } from "./data.ts";
import { StatusMark } from "./status-mark.tsx";
import { shortId, statuses } from "./workflow.ts";

export function OrdersPage() {
  const { t } = useTranslation();
  const { order } = useParams({ strict: false });
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] lg:grid-cols-[23rem_minmax(0,1fr)]">
      <title>{t("orders.title")}</title>
      <section
        aria-label={t("orders.list")}
        className={clsx(
          "border-line min-h-0 flex-col lg:flex lg:border-r",
          order ? "hidden" : "flex",
        )}
      >
        <Filters />
        <OrderList selected={order} />
      </section>
      <div className={clsx("min-h-0 overflow-y-auto", !order && "hidden lg:block")}>
        {order ? (
          <Outlet />
        ) : (
          <p className="text-muted grid h-full place-items-center">{t("orders.choose")}</p>
        )}
      </div>
    </div>
  );
}

const groups: readonly { label: "open" | "finished"; statuses: readonly OrderStatus[] }[] = [
  { label: "open", statuses: statuses.slice(0, 3) },
  { label: "finished", statuses: statuses.slice(3) },
];

function Filters() {
  const { t } = useTranslation();
  const search = useOrderSearch();
  const navigate = useNavigate({ from: "/orders" });
  const input = useSearchInput(search.q ?? "", (q) => {
    navigate({
      to: ".",
      replace: true,
      search: (previous) => ({ ...previous, q: q || undefined }),
    }).catch(reportError);
  });

  return (
    <header className="border-line grid gap-3 border-b p-4 lg:px-5">
      <h1 className="flex min-h-10 items-center text-xl lg:min-h-9">{t("orders.title")}</h1>
      <SearchInput label={t("orders.search")} {...input} />
      <Select
        aria-label={t("orders.show")}
        value={search.status ?? ""}
        onChange={({ target }) => {
          const status = statuses.find((name) => name === target.value);
          navigate({ to: ".", search: (previous) => ({ ...previous, status }) }).catch(reportError);
        }}
      >
        <option value="">{t("orders.all")}</option>
        {groups.map((group) => (
          <optgroup key={group.label} label={t(`orders.group.${group.label}`)}>
            {group.statuses.map((status) => (
              <option key={status} value={status}>
                {t(`orders.status.${status}`)}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </header>
  );
}

function OrderList({ selected }: { selected: string | undefined }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const orders = useOrders();
  const { items } = orders;
  const search = useOrderSearch();

  if (!items) {
    if (!orders.isError) return <Loading rows={6} />;
    return <LoadFailed error={orders.error} retry={() => orders.refetch()} />;
  }
  if (!items.length) {
    if (!search.q && !search.status) {
      return <Empty title={t("orders.none")} help={t("orders.noneHelp")} />;
    }
    return (
      <Empty title={t("orders.emptySearch")} help={t("orders.emptySearchHelp")}>
        <Link
          to="/orders"
          className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink font-medium underline underline-offset-4"
        >
          {t("inbox.clearFilters")}
        </Link>
      </Empty>
    );
  }

  const days = Map.groupBy(items, (item) => formatDay(item.createdAt, t, locale));
  return (
    <div
      data-orders
      className={clsx(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 transition-opacity",
        orders.isPlaceholderData && "opacity-60",
      )}
    >
      {Array.from(days, ([day, placed]) => (
        <section key={day}>
          <h2 className="text-muted sticky top-0 z-10 bg-white px-4 pt-4 pb-1.5 text-sm first-letter:uppercase lg:px-5">
            {day}
          </h2>
          <ul className="px-2">
            {placed.map((item) => (
              <li key={item.orderId}>
                <OrderRow item={item} selected={item.orderId === selected} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {orders.hasNextPage && (
        <div className="px-4 pt-3 lg:px-5">
          <Button
            pending={orders.isFetchingNextPage}
            onClick={() => {
              orders.fetchNextPage().catch(reportError);
            }}
          >
            {t("orders.more")}
          </Button>
        </div>
      )}
    </div>
  );
}

function moveFocus(event: KeyboardEvent<HTMLAnchorElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const links = [...(event.currentTarget.closest("[data-orders]")?.querySelectorAll("a") ?? [])];
  links[links.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
}

function OrderRow({ item, selected }: { item: OrderItem; selected: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const search = useOrderSearch();
  const { orderId, title, amount, currency, refunded, status, delivery, createdAt } = item;
  const Icon = delivery === "shipping" ? Truck : Store;
  const money = (value: number) => formatMoney(value, currency, locale);
  return (
    <Link
      from="/orders"
      to="/orders/$order"
      params={{ order: orderId }}
      search={search}
      onKeyDown={moveFocus}
      aria-current={selected ? "true" : undefined}
      className={clsx(
        "block scroll-my-12 rounded-lg px-2 py-2.5 transition-colors duration-150 lg:px-3",
        selected ? "bg-mint-wash" : "hover:bg-mist",
      )}
    >
      <span className="flex items-baseline gap-3">
        <span className={clsx("min-w-0 flex-1 truncate", status === "placed" && "font-semibold")}>
          {title}
        </span>
        <span className="tabular-nums">{money(amount)}</span>
      </span>
      <span className="mt-1 flex items-center gap-3">
        <StatusMark status={status} delivery={delivery} />
        <span className="text-muted flex min-w-0 flex-1 items-center gap-1.5">
          <Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="sr-only">{t(`orders.delivery.${delivery}`)}</span>
          <span className="truncate tabular-nums">{shortId(orderId)}</span>
        </span>
        <time
          dateTime={new Date(createdAt).toISOString()}
          title={formatMoment(createdAt, locale)}
          className="text-muted tabular-nums"
        >
          {formatTime(createdAt, locale)}
        </time>
      </span>
      {refunded > 0 && (
        <span className="text-muted mt-1 block tabular-nums">
          {refunded === amount
            ? t("orders.refundedFull")
            : t("orders.refundedPart", { amount: money(refunded) })}
        </span>
      )}
    </Link>
  );
}
