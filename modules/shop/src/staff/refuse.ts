import { orRefuse, refuseIf } from "@repo/data";
import type { Said } from "@repo/definition/texts";
import { checkPerson, Database, RuleBroken, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { findOrders, isReleased, orderById } from "../orders/rows.ts";
import { orderNumberIn } from "../orders/terms.ts";
import { forStaff } from "../texts/staff/index.ts";

export const canDraft = checkPerson(["orders.edit", "payments.read"]);

const noOrder = staffRefusal("not_found", forStaff.said("order.none"));

/** An order with a number, also one that waits for its money. */
export const placedOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  return order && order.placed_at !== null ? order : yield* noOrder;
});

export const releasedOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* placedOrder(id);
  if (isReleased(order)) return order;
  return yield* staffRefusal("condition", forStaff.said("order.unpaid"));
});

/** An order by its number, or by its ID. A buyer who never went on to pay has only a cart. */
export const orderNamed = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Database;
  const reference = orderNumberIn(name);
  const [order] = yield* findOrders(
    reference === null ? sql`id = ${name}` : sql`reference = ${reference}`,
  );
  const isKnown =
    order && (order.placed_at !== null || (!order.staff_draft && order.payment_id !== null));
  return isKnown ? order : yield* noOrder;
});

export const refuseWith = Effect.map(
  refuseIf,
  (refuse) => (says: Said, broken: Statement<object>) =>
    refuse(staffRefusal("condition", says), broken),
);

export const ifNoReturn = Effect.fnUntraced(function* (order: string, parcel: number) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  return [
    refuse(
      forStaff.said("order.cameBack"),
      sql`SELECT 1 FROM shop_parcels p JOIN shop_return_pieces x ON x.parcel_id=p.id
        JOIN shop_returns r ON r.id=x.inspection WHERE p.order_id=${order}
        AND r.origin='buyer' AND p.number=${parcel} LIMIT 1`,
    ),
    refuse(
      forStaff.said("order.returnRequested"),
      sql`SELECT 1 FROM shop_return_requests WHERE order_id=${order}
        AND parcel=${parcel} AND state IN ('pending','approved') LIMIT 1`,
    ),
  ];
});

// A second staff member can change the order before this batch runs.
export const onlyIf = Effect.fnUntraced(function* (id: string, fits: Statement<object>) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  return refuse(
    forStaff.said("order.changed"),
    sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_orders WHERE id = ${id} AND (${fits}))`,
  );
});

/** `once` must identify a unique constraint that only this action can violate. */
export const saveOnce = Effect.fnUntraced(function* (
  statements: readonly Statement<object>[],
  once?: string,
) {
  const { batch } = yield* Database;
  yield* batch(statements).pipe(
    Effect.catchTag("RuleBroken", (broken: RuleBroken) =>
      once !== undefined && broken.kind === "unique" && broken.rule.startsWith(once)
        ? Effect.void
        : orRefuse(broken),
    ),
  );
});
