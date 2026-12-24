import type { Order, OrderChange, OrderEvent, StockRestoration } from "@repo/orders-contract";

type State = Pick<Order, "status" | "tracking" | "returned">;

/** What the site hears about each change that staff make. */
export const events = {
  pack: "packed",
  dispatch: "dispatched",
  track: "tracked",
  deliver: "delivered",
  collect: "collected",
  cancel: "cancelled",
  return: "returned",
} as const satisfies Record<OrderChange["action"], OrderEvent>;

function goods(order: Pick<Order, "terms">) {
  return order.terms.lines.filter((line) => line.kind === "physical");
}

export function transition(order: State & Pick<Order, "terms">, change: OrderChange): State | null {
  const { status, tracking, returned } = order;
  const delivery = order.terms.delivery.kind;
  switch (change.action) {
    case "pack":
      return status === "placed" ? { status: "packed", tracking, returned } : null;
    case "cancel":
      return status === "placed" || status === "packed"
        ? { status: "cancelled", tracking, returned }
        : null;
    case "collect":
      return status === "packed" && delivery === "collection"
        ? { status: "collected", tracking, returned }
        : null;
    case "dispatch":
      return status === "packed" && delivery === "shipping"
        ? { status: "dispatched", tracking: change.tracking ?? null, returned }
        : null;
    case "track":
      return status === "dispatched" ? { status, tracking: change.tracking, returned } : null;
    case "deliver":
      return status === "dispatched" ? { status: "delivered", tracking, returned } : null;
    case "return": {
      if (status !== "delivered" && status !== "collected" && status !== "partiallyReturned")
        return null;
      const quantities = new Map(returned.map((line) => [line.variantId, line.quantity]));
      const sold = new Map(goods(order).map((line) => [line.variantId, line.quantity]));
      const received = new Map(change.lines.map((line) => [line.variantId, line.quantity]));
      if (received.size !== change.lines.length) return null;
      for (const [id, quantity] of received) {
        const total = (quantities.get(id) ?? 0) + quantity;
        if (total > (sold.get(id) ?? 0)) return null;
        quantities.set(id, total);
      }
      const complete = sold.entries().every(([id, count]) => quantities.get(id) === count);
      return {
        status: complete ? "returned" : "partiallyReturned",
        tracking,
        returned: Array.from(quantities, ([variantId, quantity]) => ({ variantId, quantity })),
      };
    }
  }
}

export function restoration(
  order: Pick<Order, "orderId" | "terms">,
  change: OrderChange,
): StockRestoration | null {
  if (change.action !== "return" && change.action !== "cancel") return null;
  const { orderId, terms } = order;
  if (terms.stockedBy === null) return null;
  const returned = change.action === "return";
  return {
    reference: terms.reference,
    idempotencyKey: returned ? change.revision : orderId,
    reason: returned ? "return" : "refund",
    lines: returned
      ? change.lines
      : goods(order).map(({ variantId, quantity }) => ({ variantId, quantity })),
  };
}
