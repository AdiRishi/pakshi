import type { Money } from "pakshi";

import { site } from "./site";

const receipt = await site.shop.orders.get({ link: "receipt-link" });
if (receipt) {
  receipt.createdAt satisfies Date;
  receipt.total satisfies Money;
  for (const line of receipt.lines) {
    line.price satisfies Money;
    line.comesOn satisfies string | null;
    line.waiting satisfies number;
  }
  for (const payment of receipt.receipts) {
    payment.paidAt satisfies Date | null;
    payment.amount satisfies Money;
  }
  if (receipt.status === "placed") receipt.status satisfies "placed";
  if (receipt.news === "again") receipt.news satisfies "again";
  // @ts-expect-error An unfinished checkout has no receipt.
  "started" satisfies typeof receipt.status;
  // @ts-expect-error Only the business lookup returns the buyer.
  "buyer" satisfies keyof typeof receipt;
  // @ts-expect-error A receipt link does not identify an account.
  "accountId" satisfies keyof typeof receipt;
}

// @ts-expect-error A visitor cannot look up an order by its ID.
await site.shop.orders.get({ id: "order-1" });
