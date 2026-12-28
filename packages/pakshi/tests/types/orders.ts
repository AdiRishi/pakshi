import type { OpenedOrder, Order } from "pakshi";
import { expectTypeOf } from "vitest";

import type { CallResult } from "../../src/calling/calls.ts";
import { site } from "../blocks-site/site.ts";

expectTypeOf<NonNullable<CallResult<"orders.one">>>().toEqualTypeOf<Order>();
expectTypeOf<NonNullable<CallResult<"shop.orders.get">>>().toEqualTypeOf<OpenedOrder>();

const order = await site.system.shop.orders.get({ id: "order-1" });
const receipt = await site.shop.orders.get({ link: "receipt-link" });
expectTypeOf(order).toEqualTypeOf<Order | null>();
expectTypeOf(receipt).toEqualTypeOf<OpenedOrder | null>();

if (receipt) {
  expectTypeOf(receipt).not.toHaveProperty("buyer");
  expectTypeOf(receipt).not.toHaveProperty("accountId");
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
