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

export const closeUnpaidAt = (order: string, at: number) =>
  Jobs.use((jobs) => jobs.save(closeUnpaidJob, { order }, { key: order, at: new Date(at) }));

const isOverdue = (order: OrderRow, now: number) =>
  order.status === "placed" &&
  order.paid_at === null &&
  order.fulfilment_state === "unsent" &&
  order.pay_until !== null &&
  order.pay_until <= now;

// Staff handle packed orders. If a provider is silent, the buyer may still have paid in time.
export const closeUnpaidOrder = Effect.fn("shop.closeUnpaid")(function* ({
  order: id,
}: {
  readonly order: string;
}) {
  const now = yield* Clock.currentTimeMillis;
  const found = yield* orderById(id);
  if (!found || !isOverdue(found, now) || found.payment_id === null) return;
  if (!(yield* isSettled(found.payment_id))) {
    const retry = yield* closeUnpaidAt(id, now + hour);
    return yield* carryOut([retry]);
  }
  yield* transaction(
    Effect.gen(function* () {
      const order = yield* orderById(id);
      if (!order || !isOverdue(order, now) || order.payment_id === null) return;
      // Closing the payment can cancel the order through the payment hook.
      yield* closeUnpaid(order.payment_id);
      if ((yield* orderById(id))?.status === "cancelled") {
        const email = yield* emailBuyer(id, { about: "unpaid", parcel: null });
        yield* carryOut([email]);
      }
    }),
  );
});
