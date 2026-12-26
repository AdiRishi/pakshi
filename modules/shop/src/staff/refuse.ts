import { orRefuse, refuseIf } from "@repo/data";
import type { Said } from "@repo/definition/texts";
import { Database, RuleBroken, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { isShown, orderById } from "../orders/rows.ts";
import { forStaff } from "../texts/staff/index.ts";

/** An order that staff see. */
export const shownOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  if (order && isShown(order)) return order;
  return yield* staffRefusal("not_found", forStaff.said("order.none"));
});

/** Stops a batch with a sentence for staff if `broken` finds something. */
export const refuseWith = Effect.map(
  refuseIf,
  (refuse) => (says: Said, broken: Statement<object>) =>
    refuse(staffRefusal("condition", says), broken),
);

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
