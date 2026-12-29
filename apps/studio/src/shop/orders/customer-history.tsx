import { dayOf } from "@repo/definition/values";
import type { WireMoney } from "@repo/definition/wire";
import { LinkList, Loaded, Section, TextLink, useFormat, type LinkRow } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CreditCard, ShoppingBag, Truck, Undo2 } from "lucide-react";

import { ask, type Answer } from "../../api.ts";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { InvoiceLinks, useInvoicesOf } from "../../invoices/of-payment.tsx";
import { useMoney } from "../../money/names.ts";
import { words as paymentWords } from "../../money/words.ts";
import { useMayOpen, usePageNames } from "../../shell/menu.tsx";
import { useClock } from "../../shell/site.ts";
import { useThings } from "../things.ts";
import { historyWords } from "./history-words.ts";
import { linkToOrdersOf } from "./of-person.tsx";
import { progressWords } from "./progress-words.ts";
import { awaitingCreditNumber } from "./returns/options.ts";
import { Amount, CreditNotes } from "./returns/refund.tsx";
import { words as returnWords } from "./returns/words.ts";
import { words } from "./words.ts";

type History = Answer<"orders.history">;
type Purchase = History["orders"][number];

export function CustomerHistory({ person }: { person: { id: string; name: string } }) {
  const text = useWords(historyWords);
  const names = usePageNames();
  const query = useQuery({
    ...ask("orders.history", { person: person.id }),
    refetchInterval: ({ state }) =>
      state.data?.orders.some(
        ({ funding, refunds }) =>
          funding.goingBack.$money[0] ||
          funding.checking.$money[0] ||
          refunds.some(awaitingCreditNumber),
      )
        ? 10000
        : false,
  });
  return (
    <Loaded from={query}>
      {({ orders, totals, hasMore }) => {
        const [latest] = orders;
        if (!latest) return null;
        return (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Section
              title={text.history}
              action={hasMore ? { label: names.orders, link: linkToOrdersOf(person) } : undefined}
            >
              {orders.map((order) => (
                <PurchaseHistory key={order.id} order={order} />
              ))}
            </Section>
            <aside className="grid min-w-0 gap-4">
              {totals.map((total) => (
                <Spend key={total.paid.$money[1]} total={total} person={person.id} />
              ))}
              <Documents order={latest} />
            </aside>
          </div>
        );
      }}
    </Loaded>
  );
}

function PurchaseHistory({ order }: { order: Purchase }) {
  const labels = useWords(words);
  const text = useWords(historyWords);
  const progress = useWords(progressWords);
  const returns = useWords(returnWords);
  const { moment } = useFormat();
  const money = useMoney();
  const paymentText = useWords(paymentWords);
  const name = labels.order(order.number);
  const describe = useThings();
  const link = <Link to="/orders/$order" params={{ order: order.number }} />;
  const { funding } = order;
  const amounts: [string, WireMoney][] = [
    [progress.paid, funding.paid],
    [text.refunded, funding.refunded],
    [progress.pending, funding.goingBack],
    [progress.disputed, funding.disputed],
    funding.checking.$money[0]
      ? [progress.checking, funding.checking]
      : [progress.due, funding.due],
  ];
  const rows: LinkRow[] = [
    {
      id: order.id,
      label: [name, describe(order.things)].filter(Boolean).join(" · "),
      lead: <ShoppingBag aria-hidden />,
      link,
      detail: [
        moment(order.at),
        ...(funding.isTest ? [paymentText.test] : []),
        ...(funding.held
          ? [progress.hold]
          : funding.checking.$money[0]
            ? []
            : [labels.status[order.status]]),
        ...amounts.flatMap(([label, amount]) =>
          amount.$money[0] ? [`${label} ${money(amount)}`] : [],
        ),
        ...(funding.refunded.$money[0] || funding.disputed.$money[0]
          ? [`${text.retained} ${money(funding.retained)}`]
          : []),
      ].join(" · "),
    },
  ];
  for (const refund of order.refunds) {
    const item = order.returns.find((one) => one.id === refund.inspection);
    rows.push({
      id: "refund-" + refund.id,
      label: item ? titleOfReturn(item) : returns.goodwillLabel,
      lead: <Undo2 aria-hidden />,
      link,
      detail: (
        <>
          {moment(refund.at)}
          <CreditNotes credits={refund.credits} />
        </>
      ),
    });
  }
  function titleOfReturn(item: Purchase["returns"][number]) {
    if (item.from === "shelf" || item.resolution === "cancelled") return text.cancelled;
    if (item.resolution === "exchange") return returns.exchanged;
    return item.from === "carrier" ? returns.carrier : text.returned;
  }
  for (const item of order.returns) {
    if (order.refunds.some((r) => r.inspection === item.id)) continue;
    rows.push({
      id: "return-" + item.id,
      label: titleOfReturn(item),
      lead: <Undo2 aria-hidden />,
      link,
      detail: [moment(item.at), item.parcel && returns.parcel(item.parcel)]
        .filter(Boolean)
        .join(" · "),
    });
  }
  for (const parcel of order.parcels) {
    rows.push({
      id: "parcel-" + parcel.number,
      label: order.status === "collected" ? labels.status.collected : text.sent(parcel.number),
      lead: <Truck aria-hidden />,
      link,
      detail: [moment(parcel.at), parcel.courier].filter(Boolean).join(" · "),
    });
  }
  const unpaid = funding.held
    ? progress.hold
    : funding.checking.$money[0]
      ? progress.checking
      : funding.declined
        ? progress.declined
        : text.open;
  for (const payment of order.payments) {
    rows.push({
      id: payment.id,
      label: returns.purpose[payment.purpose],
      lead: <CreditCard aria-hidden />,
      link: <Link to="/payments/$id" params={{ id: payment.id }} />,
      detail: payment.paidAt === null ? unpaid : moment(payment.paidAt),
      end: money(payment.amount),
    });
  }
  return <LinkList label={name} rows={rows} />;
}

function Spend({ total, person }: { total: History["totals"][number]; person: string }) {
  const names = usePageNames();
  const text = useWords(historyWords);
  const progress = useWords(progressWords);
  const money = useMoney();
  const { timeZone } = useClock();
  const canSeeSales = useMayOpen()("/shop/sales");
  const now = useNow();
  return (
    <Section title={text.spend}>
      <Amount name={names.orders}>{total.orders}</Amount>
      <Amount name={text.purchases}>{money(total.paid)}</Amount>
      <Amount name={text.refunded}>{money(total.refunded)}</Amount>
      {total.disputed.$money[0] > 0 && (
        <Amount name={progress.disputed}>{money(total.disputed)}</Amount>
      )}
      <div className="border-border border-t pt-3">
        <Amount name={text.retained}>
          <strong>{money(total.retained)}</strong>
        </Amount>
      </div>
      {total.goingBack.$money[0] > 0 && (
        <Amount name={progress.pending}>{money(total.goingBack)}</Amount>
      )}
      {canSeeSales && (
        <TextLink
          link={
            <Link
              to="/shop/sales"
              search={{
                currency: total.paid.$money[1],
                customer: person,
                days: [dayOf(total.first, timeZone), dayOf(now, timeZone)],
              }}
            />
          }
        >
          {text.sales}
        </TextLink>
      )}
    </Section>
  );
}

function Documents({ order }: { order: Purchase }) {
  const text = useWords(historyWords);
  const labels = useWords(words);
  const invoices = useInvoicesOf({
    source: "shop",
    sourceId: order.id,
    at: Math.max(order.at, ...order.refunds.map((r) => r.at)),
  });
  if (!invoices.length) return null;
  const title = text.documents(labels.order(order.number));
  return (
    <Section title={title}>
      <InvoiceLinks invoices={invoices} label={title} />
    </Section>
  );
}
