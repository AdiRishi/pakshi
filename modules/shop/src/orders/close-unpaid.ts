import { call } from "@repo/module/contract";
import { transaction } from "@repo/module/runtime";
import { closeUnpaid } from "@repo/payments";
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

/** Whether the last day to pay an order is over. */
const isOverdue = ({ status, paid_at: paidAt, pay_until: until }: OrderRow, now: number) =>
  status === "placed" && paidAt === null && until !== null && until <= now;

/**
 * Nobody paid an order by its last day. It ends, and its buyer hears of it. One that is packed already
 * waits for staff, who see it on the first page.
 */
export const closeUnpaidOrder = Effect.fn("shop.closeUnpaid")(function* ({
  order: id,
}: {
  readonly order: string;
}) {
  yield* transaction(
    Effect.gen(function* () {
      const order = yield* orderById(id);
      if (!order || !isOverdue(order, yield* Clock.currentTimeMillis)) return;
      if (order.fulfilment_state !== "unsent" || order.payment_id === null) return;
      // The payment tells the order, which then ends by itself.
      yield* closeUnpaid(order.payment_id);
      if ((yield* orderById(id))?.status === "cancelled")
        yield* carryOut(yield* emailBuyer(id, "unpaid"));
    }),
  );
});
