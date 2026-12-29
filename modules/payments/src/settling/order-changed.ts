import { log, tell, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { orderMoney } from "../contract/orders.ts";

/*
 * Whoever changes a payment of an order lets the shop follow, with one of these two. Ask as long as you
 * can still go back, and let the refusal pass. Tell once the money has moved, or goes back to its buyer.
 */

type Refund = NonNullable<(typeof orderMoney)["hooks"]>["changed"]["input"]["Type"]["refund"];

/** The shop can refuse, and then nothing happens. */
export const askOrder = (order: string | null, refund?: Refund) =>
  order === null
    ? Effect.void
    : Effect.asVoid(tell(orderMoney, "changed", { order, ...(refund && { refund }) }));

/** Whether the shop cancels the order of a payment that nobody makes by its last day. */
export const endsUnpaid = ({ goods: order, dueOn }: Pick<Payment, "goods" | "dueOn">) =>
  order === null || dueOn === null
    ? Effect.succeed(false)
    : Effect.map(tell(orderMoney, "ends", { order }), (answers) => answers.some(Boolean));

/** Nobody can refuse it any more. */
export const tellOrder = (order: string | null, refund?: Refund) =>
  transaction(askOrder(order, refund)).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      log.error("An order doesn't follow its money", refusal),
    ),
  );
