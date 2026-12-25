import { orRefuse, refuseIf } from "@repo/data";
import { Database, RuleBroken, staffRefusal, type Words } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { isPlaced, orderById } from "../orders/rows.ts";

export const placedOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  if (order && isPlaced(order)) return order;
  return yield* staffRefusal("not_found", {
    en: "There is no such order.",
    fr: "Cette commande n'existe pas.",
  });
});

/** Stops a batch with a sentence for staff if `broken` finds something. */
export const refuseWith = Effect.map(
  refuseIf,
  (refuse) => (words: Words, broken: Statement<object>) =>
    refuse(staffRefusal("condition", words), broken),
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
