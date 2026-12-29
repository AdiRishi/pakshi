import { Section, TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { useMayOpen } from "../shell/menu.tsx";
import type { Order } from "../shop/data.ts";
import { historyWords } from "../shop/orders/history-words.ts";
import { PaymentStrip } from "../shop/orders/payment-strip.tsx";
import { Receipts, useOrderSales } from "../shop/orders/payments.tsx";
import { progressWords } from "../shop/orders/progress-words.ts";
import { useOptions, type Funding } from "../shop/orders/returns/options.ts";
import { words as returnWords } from "../shop/orders/returns/words.ts";
import { nameOf } from "../shop/orders/use-queue.ts";
import { words as orderWords } from "../shop/orders/words.ts";

export function OrderPayments({
  order,
  funding,
  selected,
}: {
  order: Order;
  funding: Funding;
  selected: string;
}) {
  const labels = useWords(orderWords);
  const text = useWords(historyWords);
  const progress = useWords(progressWords);
  const returns = useWords(returnWords);
  const { available, refund } = useOptions(order);
  const sales = useOrderSales(order, funding);
  const canSeeSales = useMayOpen()("/shop/sales");
  const params = { order: nameOf(order) };
  return (
    <Section
      title={text.receipts}
      action={{
        label: order.number === null ? labels.withoutNumber : labels.order(order.number),
        link: <Link to="/orders/$order" params={params} />,
      }}
    >
      <PaymentStrip {...funding} />
      <Receipts order={order} funding={funding} selected={selected} />
      {order.number !== null && (
        <div className="flex flex-wrap justify-between gap-3">
          {canSeeSales && <TextLink link={sales}>{progress.sales}</TextLink>}
          {available && (
            <TextLink link={<Link to="/orders/$order/returns" params={params} />}>
              {refund ? returns.start : returns.goods}
            </TextLink>
          )}
        </div>
      )}
    </Section>
  );
}
