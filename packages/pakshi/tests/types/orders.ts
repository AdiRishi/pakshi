import type { Cart, OpenedCheckout, OpenedOrder, Order } from "pakshi";
import { expectTypeOf } from "vitest";

import type { CallResult } from "../../src/calling/calls.ts";
import { site } from "../blocks-site/site.ts";

expectTypeOf<NonNullable<CallResult<"orders.one">>>().toEqualTypeOf<Order>();
type Receipt = NonNullable<CallResult<"shop.orders.get">>;
expectTypeOf<Omit<Receipt, "returnRequests">>().toEqualTypeOf<
  Omit<OpenedOrder, "returnRequests">
>();
expectTypeOf<CallResult<"shop.cart.get">>().toEqualTypeOf<Cart>();
type Quote = Extract<CallResult<"shop.open_checkout">, { readonly deliveries: unknown }>;
expectTypeOf<Omit<Quote, "typed">>().toEqualTypeOf<Omit<OpenedCheckout, "typed">>();

const order = await site.system.shop.orders.get({ id: "order-1" });
const receipt = await site.shop.orders.get({ link: "receipt-link" });
expectTypeOf(order).toEqualTypeOf<Order | null>();
expectTypeOf(receipt).toEqualTypeOf<OpenedOrder | null>();

if (receipt) {
  expectTypeOf(receipt).not.toHaveProperty("buyer");
  expectTypeOf(receipt).not.toHaveProperty("accountId");
  for (const request of receipt.returnRequests?.requests ?? []) {
    expectTypeOf(request.state).toEqualTypeOf<
      "pending" | "approved" | "declined" | "received" | "closed"
    >();
    expectTypeOf(request.deducts).toEqualTypeOf<boolean>();
    expectTypeOf(request.deduction.minorUnits).toEqualTypeOf<number>();
  }
}

// @ts-expect-error A visitor needs the receipt link to look up an order.
await site.shop.orders.get({ id: "order-1" });

const drafts = site.system.shop.drafts;
const draft = await drafts.get({ id: crypto.randomUUID() });
const { id, revision } = draft;
const review = await drafts.review({ id, revision });
expectTypeOf(review.current.dueNow.minorUnits).toEqualTypeOf<number>();
await drafts.submit({ id, revision, confirmation: review.confirmation });
// @ts-expect-error Visitors cannot create or inspect staff drafts.
await site.shop.drafts.get({ id });
// @ts-expect-error The exact reviewed quote must be confirmed.
await drafts.submit({ id, revision });

const orders = site.system.shop.orders;
const inspection = { id, inspection: "returned-shirts" };
const selection = { ...inspection, items: [{ line: "shirt", variant: "large" }] };
const exchange = await orders.reviewExchange(selection);
expectTypeOf(exchange.difference.minorUnits).toEqualTypeOf<number>();
await orders.exchange({ ...selection, seen: exchange.seen, once: crypto.randomUUID() });
// @ts-expect-error A different replacement must be reviewed before accepting its price.
await orders.exchange({ ...selection, once: crypto.randomUUID() });
// @ts-expect-error Claim history belongs to the business, even for a signed-in buyer.
await site.shop.orders.claims({ id });

const edit = { id, revision, changes: [], additions: [{ variant: "belt", quantity: 1 }] };
const { reviewed } = await orders.reviewEdit(edit);
const sent = await orders.submitEdit({ ...edit, reviewed, action: { kind: "send", minutes: 20 } });
await orders.decideEdit({ id, proposal: sent.proposal, action: { kind: "withdraw" } });
if (receipt?.edit?.status === "pending") {
  await site.shop.orders.respond({
    link: "receipt-link",
    proposal: receipt.edit.proposal,
    decision: "accept",
  });
  expectTypeOf(receipt.edit).not.toHaveProperty("decidedBy");
}
// @ts-expect-error A visitor cannot propose their own order terms.
await site.shop.orders.reviewEdit(edit);
