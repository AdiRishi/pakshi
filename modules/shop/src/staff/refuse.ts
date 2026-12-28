import { orRefuse, refuseIf } from "@repo/data";
import type { Said } from "@repo/definition/texts";
import { checkPerson, Database, RuleBroken, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { findOrders, isReleased, orderById } from "../orders/rows.ts";
import { forStaff } from "../texts/staff/index.ts";

export const canDraft = checkPerson(["orders.edit", "payments.read"]);

const noOrder = staffRefusal("not_found", forStaff.said("order.none"));

/** An order with a number, also one that waits for its money. */
export const placedOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  return order && order.placed_at !== null ? order : yield* noOrder;
});

/** An order that staff may pack, for a step that needs one. */
export const releasedOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* placedOrder(id);
  if (isReleased(order)) return order;
  return yield* staffRefusal("condition", forStaff.said("order.unpaid"));
});

/** An order by its number, or by its ID. A buyer who never went on to pay has only a cart. */
export const orderNamed = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Database;
  const isNumber = /^\d{1,15}$/u.test(name);
  const [order] = yield* findOrders(isNumber ? sql`number = ${Number(name)}` : sql`id = ${name}`);
  const isKnown =
    order && (order.placed_at !== null || (!order.staff_draft && order.payment_id !== null));
  return isKnown ? order : yield* noOrder;
});

/** Stops a batch with a sentence for staff if `broken` finds something. */
export const refuseWith = Effect.map(
  refuseIf,
  (refuse) => (says: Said, broken: Statement<object>) =>
    refuse(staffRefusal("condition", says), broken),
);

/** Stops a batch if a colleague was faster, so that this step doesn't fit the order any more. */
export const onlyIf = Effect.fnUntraced(function* (id: string, fits: Statement<object>) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  return refuse(
    forStaff.said("order.changed"),
    sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_orders WHERE id = ${id} AND (${fits}))`,
  );
});

/**
 * Saves what a click in Studio asks for. `once` names a row that only this click makes, so the
 * second of two changes nothing.
 */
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
