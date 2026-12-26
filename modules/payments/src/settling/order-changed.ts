import { log, tell, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { orderMoney } from "../contract/orders.ts";

/*
 * Whoever changes a payment of an order lets the shop follow, with one of these two. Ask as long as you
 * can still go back, and let the refusal pass. Tell once the money has moved, or goes back to its buyer.
 */

/** The shop can refuse, and then nothing happens. It answers whether it tells the site itself. */
export const askOrder = (order: string | null) =>
  order === null
    ? Effect.succeed(false)
    : Effect.map(tell(orderMoney, "changed", { order }), (answers) => answers.some(Boolean));

/** Whether the shop cancels the order of a payment that nobody makes by its last day. */
export const endsUnpaid = ({ goods: order, dueOn }: Pick<Payment, "goods" | "dueOn">) =>
  order === null || dueOn === null
    ? Effect.succeed(false)
    : Effect.map(tell(orderMoney, "ends", { order }), (answers) => answers.some(Boolean));

/** Nobody can refuse it any more. */
export const tellOrder = (order: string | null) =>
  transaction(Effect.asVoid(askOrder(order))).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      log.error("An order doesn't follow its money", refusal),
    ),
  );
