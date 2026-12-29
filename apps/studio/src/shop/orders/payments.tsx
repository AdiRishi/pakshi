import { dayOf } from "@repo/definition/values";
import { Mark, Section, TextLink, useFormat } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { words as moneyWords } from "../../money/words.ts";
import { useMayOpen } from "../../shell/menu.tsx";
import { useClock } from "../../shell/site.ts";
import type { Order } from "../data.ts";
import { PaymentStrip } from "./payment-strip.tsx";
import { progressWords } from "./progress-words.ts";
import { useReceiptName, type Funding } from "./returns/options.ts";
import { Amount } from "./returns/refund.tsx";
import { words as returnWords } from "./returns/words.ts";
import { words } from "./words.ts";

export function useOrderSales(order: Order, funding: Funding) {
  const now = useNow();
  const { timeZone } = useClock();
  return (
    <Link
      to="/shop/sales"
      search={{
        order: order.id,
        currency: funding.paid.$money[1],
        days: [dayOf(order.at, timeZone), dayOf(now, timeZone)],
      }}
    />
  );
}

export function Payments({ order, funding }: { order: Order; funding: Funding }) {
  const text = useWords(words);
  const progress = useWords(progressWords);
  const money = useMoney();
  const canSeeSales = useMayOpen()("/shop/sales");
  const sales = useOrderSales(order, funding);
  const split =
    funding.due.$money[0] ||
    funding.checking.$money[0] ||
    funding.goingBack.$money[0] ||
    funding.refunded.$money[0] ||
    funding.disputed.$money[0];
  return (
    <Section
      title={text.payment}
      action={canSeeSales && order.number ? { label: progress.sales, link: sales } : undefined}
    >
      {split > 0 && <PaymentStrip {...funding} />}
      <Receipts order={order} funding={funding} />
      <div className="border-border grid gap-1 border-t pt-3">
        <Amount name={progress.totalPaid}>
          <strong>{money(funding.paid)}</strong>
        </Amount>
        {funding.credit.$money[0] > 0 && (
          <Amount name={progress.credit}>{money(funding.credit)}</Amount>
        )}
        {order.tax && <Amount name={text.tax}>{money(order.tax)}</Amount>}
      </div>
    </Section>
  );
}

export function Receipts({
  order,
  funding,
  selected,
}: {
  order: Order;
  funding: Funding;
  selected?: string;
}) {
  const receiptName = useReceiptName(order);
  const progress = useWords(progressWords);
  const text = useWords(words);
  const { creditAvailable } = useWords(returnWords);
  const payments = useWords(moneyWords);
  const { moment } = useFormat();
  const money = useMoney();
  const states = {
    paid: progress.paid,
    open: funding.held ? progress.hold : funding.declined ? progress.declined : progress.due,
    checking: progress.checking,
    closed: progress.closed,
    mistaken: progress.mistaken,
  };
  const showAmounts =
    selected !== undefined ||
    funding.refunded.$money[0] > 0 ||
    funding.goingBack.$money[0] > 0 ||
    funding.disputed.$money[0] > 0;
  return (
    <ul className="divide-border divide-y">
      {funding.payments.map((one) => (
        <li
          key={one.id}
          className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)]"
        >
          <div className="grid justify-items-start gap-1">
            {selected === one.id ? (
              <strong aria-current="page">{receiptName(one)}</strong>
            ) : (
              <TextLink link={<Link to="/payments/$id" params={{ id: one.id }} />}>
                {receiptName(one)}
              </TextLink>
            )}
            {one.state === "paid" && one.paidAt !== null && (
              <span className="text-muted-foreground">{moment(one.paidAt)}</span>
            )}
            {one.isTest && <Mark tone="waiting">{payments.test}</Mark>}
          </div>
          {one.state === "paid" && showAmounts ? (
            <dl className="grid grid-cols-3 gap-2 tabular-nums sm:text-end">
              <div>
                <dt className="text-muted-foreground">{progress.paid}</dt>
                <dd>{money(one.amount)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{text.refunded}</dt>
                <dd>{money(one.confirmed)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{progress.kept}</dt>
                <dd>{money(one.retained)}</dd>
              </div>
            </dl>
          ) : (
            <span className="tabular-nums sm:text-end">
              {one.state !== "paid" && `${states[one.state]} · `}
              <strong>{money(one.amount)}</strong>
            </span>
          )}
          {one.credit.$money[0] > 0 && (
            <div className="sm:col-span-2 sm:text-end">
              <Mark tone="waiting">{creditAvailable(money(one.credit))}</Mark>
            </div>
          )}
          {one.goingBack.$money[0] > 0 && (
            <div className="sm:col-span-2 sm:text-end">
              <Mark tone="waiting">
                {progress.pending} · {money(one.goingBack)}
              </Mark>
            </div>
          )}
          {one.disputed.$money[0] > 0 && (
            <div className="sm:col-span-2 sm:text-end">
              <Mark tone="bad">
                {progress.disputed} · {money(one.disputed)}
              </Mark>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
