import type { OrderStatus, PaymentSummary } from "@pakshi/staff";
import { Link, Outlet, useNavigate, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { CircleCheck, CircleDashed, CircleX, Store, Truck } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { ExportList } from "../components/export-link.tsx";
import { LoadMore } from "../components/load-more.tsx";
import { moveRowFocus } from "../components/row-focus.ts";
import { SearchBox } from "../components/search-box.tsx";
import { Select } from "../components/select.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { TimeZoneNote } from "../components/time-zone-note.tsx";
import { formatDay, formatMoment, formatTime } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { formatMoney } from "../money.ts";
import { useSales, useOrderSearch, usePaymentSearch, type OrderItem } from "./data.ts";
import { RefundLabel } from "./receipt.tsx";
import { StatusMark } from "./status-mark.tsx";
import { paymentStatuses, statuses } from "./workflow.ts";

const groups: readonly { label: "open" | "finished"; statuses: readonly OrderStatus[] }[] = [
  { label: "open", statuses: statuses.slice(0, 3) },
  { label: "finished", statuses: statuses.slice(3) },
];

export function OrdersPage() {
  const { t } = useTranslation();
  const { order } = useParams({ strict: false });
  const search = useOrderSearch();
  const query = useSales({ area: "orders", search });
  const navigate = useNavigate({ from: "/orders" });
  return (
    <SalesPage
      area="orders"
      selected={order}
      search={search}
      query={query}
      onSearch={(q) => {
        navigate({ to: ".", replace: true, search: { ...search, q: q || undefined } }).catch(
          reportError,
        );
      }}
      onFilter={(value) => {
        const status = statuses.find((name) => name === value);
        navigate({ to: ".", search: { ...search, status } }).catch(reportError);
      }}
    >
      {groups.map((group) => (
        <optgroup key={group.label} label={t(`orders.group.${group.label}`)}>
          {group.statuses.map((status) => (
            <option key={status} value={status}>
              {t(`orders.status.${status}`)}
            </option>
          ))}
        </optgroup>
      ))}
    </SalesPage>
  );
}

export function PaymentsPage() {
  const { t } = useTranslation();
  const { checkout } = useParams({ strict: false });
  const search = usePaymentSearch();
  const query = useSales({ area: "payments", search });
  const navigate = useNavigate({ from: "/payments" });
  return (
    <SalesPage
      area="payments"
      selected={checkout}
      search={search}
      query={query}
      onSearch={(q) => {
        navigate({ to: ".", replace: true, search: { ...search, q: q || undefined } }).catch(
          reportError,
        );
      }}
      onFilter={(value) => {
        const status = paymentStatuses.find((name) => name === value);
        navigate({ to: ".", search: { ...search, status } }).catch(reportError);
      }}
    >
      {paymentStatuses.map((status) => (
        <option key={status} value={status}>
          {t(`payments.status.${status}`)}
        </option>
      ))}
    </SalesPage>
  );
}

/** The file only has money that moved, so on these filters it would be empty. */
const unpaid = ["pending", "expired", "rejected"];

interface ListProps {
  area: "orders" | "payments";
  selected: string | undefined;
  search: ReturnType<typeof useOrderSearch> | ReturnType<typeof usePaymentSearch>;
  query: ReturnType<typeof useSales>;
}

interface PageProps extends ListProps {
  onSearch: (value: string) => void;
  onFilter: (value: string) => void;
  children: ReactNode;
}

function SalesPage({ area, selected, search, query, onSearch, onFilter, children }: PageProps) {
  const { t } = useTranslation();
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] lg:grid-cols-[23rem_minmax(0,1fr)]">
      <title>{t(`${area}.title`)}</title>
      <section
        aria-label={t(`${area}.list`)}
        className={clsx(
          "border-line min-h-0 flex-col lg:flex lg:border-r",
          selected ? "hidden" : "flex",
        )}
      >
        <header className="border-line grid gap-3 border-b p-4 lg:px-5">
          <div className="-mr-2.5 flex min-h-10 items-center justify-between lg:min-h-9">
            <h1 className="text-xl">{t(`${area}.title`)}</h1>
            {Boolean(query.items?.length) && !unpaid.some((status) => status === search.status) && (
              <ExportList module={area} name="export" query={{ ...search }} />
            )}
          </div>
          <SearchBox label={t(`${area}.search`)} value={search.q ?? ""} onChange={onSearch} />
          <Select
            aria-label={t("orders.show")}
            value={search.status ?? ""}
            onChange={({ target }) => onFilter(target.value)}
          >
            <option value="">{t(`${area}.all`)}</option>
            {children}
          </Select>
        </header>
        <SalesList area={area} search={search} query={query} selected={selected} />
      </section>
      <div className={clsx("min-h-0 overflow-y-auto", !selected && "hidden lg:block")}>
        {selected ? (
          <Outlet />
        ) : (
          <p className="text-muted grid h-full place-items-center">{t(`${area}.choose`)}</p>
        )}
      </div>
    </div>
  );
}

function SalesList({ area, selected, search, query }: ListProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const { items } = query;
  if (!items) {
    if (!query.isError) return <Loading rows={6} />;
    return <LoadFailed error={query.error} retry={() => query.refetch()} />;
  }
  if (!items.length) {
    if (!search.q && !search.status) {
      return <Empty title={t(`${area}.none`)} help={t(`${area}.noneHelp`)} />;
    }
    return (
      <Empty title={t(`${area}.emptySearch`)} help={t("orders.emptySearchHelp")}>
        <Link
          to={area === "orders" ? "/orders" : "/payments"}
          className="text-mint-ink decoration-mint-ink/40 hover:decoration-mint-ink font-medium underline underline-offset-4"
        >
          {t("inbox.clearFilters")}
        </Link>
      </Empty>
    );
  }

  const days = Map.groupBy(items, (item) => formatDay(item.createdAt, t, clock));
  return (
    <div
      data-rows
      className={clsx(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 transition-opacity",
        query.isPlaceholderData && "opacity-60",
      )}
    >
      <TimeZoneNote
        times={items.map(({ createdAt }) => createdAt)}
        className="text-muted px-4 pt-3 text-sm lg:px-5"
      />
      {Array.from(days, ([day, placed]) => (
        <section key={day}>
          <h2 className="text-muted sticky top-0 z-10 bg-white px-4 pt-4 pb-1.5 text-sm first-letter:uppercase lg:px-5">
            {day}
          </h2>
          <ul className="px-2">
            {placed.map((item) => (
              <li key={item.checkoutId}>
                {"orderId" in item ? (
                  <OrderRow item={item} selected={item.orderId === selected} />
                ) : (
                  <PaymentRow item={item} selected={item.checkoutId === selected} />
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <LoadMore query={query} label={t("orders.more")} className="px-4 pt-3 lg:px-5" />
    </div>
  );
}

function rowProps(selected: boolean) {
  return {
    onKeyDown: moveRowFocus,
    "aria-current": selected ? ("true" as const) : undefined,
    className: clsx(
      "block scroll-my-12 rounded-lg px-2 py-2.5 transition-colors duration-150 lg:px-3",
      selected ? "bg-mint-wash" : "hover:bg-mist",
    ),
  };
}

function Row({ item, children }: { item: OrderItem | PaymentSummary; children: ReactNode }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const clock = useClock();
  const { title, others, amount, currency, createdAt, status, balance } = item;
  const money = (value: number) => formatMoney(value, currency, locale);
  const physical = "orderId" in item;
  function price() {
    if (physical) return money(amount + item.giftCard);
    if (!amount) return t("payments.noCharge");
    return status === "paid" ? t("payments.charged", { amount: money(amount) }) : money(amount);
  }
  return (
    <>
      <span className="flex items-baseline gap-3">
        <span
          className={clsx("flex min-w-0 flex-1 gap-1.5", status === "placed" && "font-semibold")}
        >
          <span className="truncate">{title}</span>
          {others > 0 && (
            <span className="text-muted shrink-0 font-normal">
              {t("orders.others", { count: others })}
            </span>
          )}
        </span>
        <span className="tabular-nums">{price()}</span>
      </span>
      <span className="mt-1 flex items-center gap-3">
        {children}
        <time
          dateTime={new Date(createdAt).toISOString()}
          title={formatMoment(createdAt, clock)}
          className="text-muted tabular-nums"
        >
          {formatTime(createdAt, clock)}
        </time>
      </span>
      {balance ? (
        <RefundLabel balance={balance} currency={currency} />
      ) : (
        physical &&
        item.refunded > 0 && (
          <span className="text-muted mt-1 block tabular-nums">
            {item.refunded === amount
              ? t("orders.refundedFull")
              : t("orders.refundedPart", { amount: money(item.refunded) })}
          </span>
        )
      )}
    </>
  );
}

function OrderRow({ item, selected }: { item: OrderItem; selected: boolean }) {
  const { t } = useTranslation();
  const search = useOrderSearch();
  const { orderId, number, contact, status, delivery } = item;
  const Icon = delivery === "shipping" ? Truck : Store;
  return (
    <Link
      from="/orders"
      to="/orders/$order"
      params={{ order: orderId }}
      search={search}
      {...rowProps(selected)}
    >
      <Row item={item}>
        <StatusMark status={status} delivery={delivery} />
        <span className="text-muted flex min-w-0 flex-1 items-center gap-1.5">
          <Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="sr-only">{t(`orders.delivery.${delivery}`)}</span>
          <span className="shrink-0 tabular-nums">{t("orders.number", { number })}</span>
          <span className="truncate">{contact.name}</span>
        </span>
      </Row>
    </Link>
  );
}

function PaymentRow({ item, selected }: { item: PaymentSummary; selected: boolean }) {
  const { t } = useTranslation();
  const search = usePaymentSearch();
  const { checkoutId, contact, status } = item;
  const Icon = status === "pending" ? CircleDashed : status === "paid" ? CircleCheck : CircleX;
  return (
    <Link
      from="/payments"
      to="/payments/$checkout"
      params={{ checkout: checkoutId }}
      search={search}
      {...rowProps(selected)}
    >
      <Row item={item}>
        <span className="inline-flex items-center gap-1.5">
          <Icon
            aria-hidden
            className={clsx(
              "size-4 shrink-0",
              status === "paid"
                ? "text-mint-ink"
                : status === "pending"
                  ? "text-beak"
                  : "text-muted",
            )}
          />
          {t(`payments.status.${status}`)}
        </span>
        <span className="text-muted min-w-0 flex-1 truncate">{contact.name || contact.email}</span>
      </Row>
    </Link>
  );
}
