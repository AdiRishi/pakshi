import { hour } from "@repo/definition/values";
import { call } from "@repo/module/contract";
import { Jobs, transaction } from "@repo/module/runtime";
import { closeUnpaid, isSettled } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { carryOut } from "./carry-out.ts";
import { orderById, type OrderRow } from "./rows.ts";
import { emailBuyer } from "./tell-buyer.ts";

export const closeUnpaidJob = call("shop.close_unpaid", {
  input: { order: Schema.String },
  output: Schema.Void,
});

/** Saves when the clock looks at an order that waits for its money. Each has one such job. */
export const closeUnpaidAt = Effect.fnUntraced(function* (order: string, at: number) {
  return yield* (yield* Jobs).save(closeUnpaidJob, { order }, { key: order, at: new Date(at) });
});

/** Whether the last day to pay an order is over, and nobody has packed it. */
const isOverdue = (order: OrderRow, now: number) =>
  order.status === "placed" &&
  order.paid_at === null &&
  order.fulfilment_state === "unsent" &&
  order.pay_until !== null &&
  order.pay_until <= now;

/**
 * Nobody paid an order by its last day. It ends, and its buyer hears of it. One that is packed already
 * waits for staff, who see it on the first page. So does one whose bank is silent, because its buyer may
 * have paid in time. The alert of its payment tells staff about that bank.
 */
export const closeUnpaidOrder = Effect.fn("shop.closeUnpaid")(function* ({
  order: id,
}: {
  readonly order: string;
}) {
  const now = yield* Clock.currentTimeMillis;
  const found = yield* orderById(id);
  if (!found || !isOverdue(found, now) || found.payment_id === null) return;
  if (!(yield* isSettled(found.payment_id)))
    return yield* carryOut([yield* closeUnpaidAt(id, now + hour)]);
  yield* transaction(
    Effect.gen(function* () {
      const order = yield* orderById(id);
      if (!order || !isOverdue(order, now) || order.payment_id === null) return;
      // The payment tells the order, which then ends by itself.
      yield* closeUnpaid(order.payment_id);
      if ((yield* orderById(id))?.status === "cancelled")
        yield* carryOut([yield* emailBuyer(id, { about: "unpaid", parcel: null })]);
    }),
  );
});
