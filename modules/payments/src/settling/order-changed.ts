import { log, tell, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { orderMoney } from "../contract/orders.ts";

// Use askOrder for reversible changes. Use tellOrder when Shop cannot stop a payment or refund.

type Refund = NonNullable<(typeof orderMoney)["hooks"]>["changed"]["input"]["Type"]["refund"];

export const askOrder = (order: string | null, refund?: Refund) =>
  order === null
    ? Effect.void
    : Effect.asVoid(tell(orderMoney, "changed", { order, ...(refund && { refund }) }));

export const endsUnpaid = ({ goods: order, dueOn }: Pick<Payment, "goods" | "dueOn">) =>
  order === null || dueOn === null
    ? Effect.succeed(false)
    : Effect.map(tell(orderMoney, "ends", { order }), (answers) => answers.some(Boolean));

export const tellOrder = (order: string | null, refund?: Refund) =>
  transaction(askOrder(order, refund)).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      log.error("An order doesn't follow its money", refusal),
    ),
  );
