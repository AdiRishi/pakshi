import type { Invocation } from "@pakshi/runtime";
import type { Order, OrderRefund, PaidOrder } from "@repo/orders-contract";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export type { Order, OrderRefund, OrderTerms, PaidOrder } from "@repo/orders-contract";

/** Orders for the physical goods that Payments sells. Each operation can repeat. */
export class Orders extends Context.Service<
  Orders,
  {
    /** Creates one order for each checkout, and returns it as the buyer sees it. */
    readonly fulfil: (order: PaidOrder) => Effect.Effect<Order, Error>;
    /** Shows the refunded total, and cancels an order that has not left if it was all refunded. */
    readonly refund: (refund: OrderRefund) => Effect.Effect<void, Error, Invocation>;
  }
>()("orders/Orders") {}
