import { log, tell, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { orderMoney } from "../contract/orders.ts";

/** Lets the shop follow the money of an order. A refusal says that its things are gone. */
export const askOrder = (order: string | null) =>
  order === null ? Effect.void : Effect.asVoid(tell(orderMoney, "changed", { order }));

/** The same where the money has changed already, so that nobody can refuse it. */
export const tellOrder = (order: string | null) =>
  transaction(askOrder(order)).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      log.error("An order doesn't follow its money", refusal),
    ),
  );
