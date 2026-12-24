import type { Database, Jobs, Site } from "@pakshi/runtime";
import type { Order, OrderEvent, StockRestoration } from "@repo/orders-contract";
import { eq } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { encodeReturned, receipt, type SavedOrder } from "./records.js";
import { encodeRestoration, saveRestock } from "./restock.js";
import { actions, orders } from "./tables.js";

interface Change {
  readonly next: Partial<
    Pick<SavedOrder, "status" | "tracking" | "returned" | "refunded" | "refundChange">
  >;
  /** What staff asked for, so that a repeat is recognised. */
  readonly command?: string;
  /** The goods to take back into stock. */
  readonly restore: StockRestoration | null;
  /** What to tell the site. Null for a change that the buyer should not hear about. */
  readonly event: OrderEvent | null;
}

/**
 * Saves a change to an order together with the work that follows from it. Returns false, and saves
 * nothing, if the order has changed since it was read.
 */
export function openChanges(
  { db, batch }: Database["Service"],
  jobs: Jobs["Service"],
  site: Site["Service"],
) {
  return Effect.fnUntraced(function* (
    order: SavedOrder,
    { next, command, restore, event }: Change,
  ) {
    const { orderId, revision } = order;
    const changed: SavedOrder = { ...order, ...next, revision: crypto.randomUUID() };
    const { status, tracking, returned, refunded, refundChange } = changed;
    const payload: { change: OrderEvent; order: Order } | null = event && {
      change: event,
      order: receipt(changed),
    };
    return yield* batch([
      db
        .insert(actions)
        .values({ orderId, revision, command, restore: restore && encodeRestoration(restore) }),
      db
        .update(orders)
        .set({
          status,
          tracking,
          returned: encodeReturned(returned),
          refunded,
          refundChange,
          revision: changed.revision,
        })
        .where(eq(orders.orderId, orderId)),
      ...(restore ? [yield* saveRestock(jobs, orderId)] : []),
      ...(payload ? yield* site.event("event:order.changed", payload, revision) : []),
    ]).pipe(
      Effect.as(true),
      Effect.catchIf(
        ({ constraint }) => constraint?.kind === "unique",
        () => Effect.succeed(false),
      ),
    );
  });
}
export type SaveChange = ReturnType<typeof openChanges>;
