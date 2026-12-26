import { nameOfThing } from "@repo/definition/values";
import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { ParcelItems } from "../contract/orders.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hereOf, itemsIn, type LineRow } from "./rows.ts";

type Pieces = typeof ParcelItems.Type;

export const unitsOf = (all: Pieces, line: string) =>
  all.reduce((sum, one) => sum + (one.line === line ? one.quantity : 0), 0);
/** Whether both have the same pieces, however they are written down. */
export const samePieces = (some: Pieces, others: Pieces) =>
  [...some, ...others].every(({ line }) => unitsOf(some, line) === unitsOf(others, line));

/** Says what is wrong with a choice, to whoever has to correct it. */
export const checkChosen = Effect.fnUntraced(function* (chosen: Pieces, lines: readonly LineRow[]) {
  const items = itemsIn(lines);
  for (const [id, some] of Map.groupBy(chosen, ({ line }) => line)) {
    const line = items.find((one) => one.id === id);
    const wrong = { fields: ["items"] };
    if (!line) return yield* staffRefusal("invalid", forStaff.said("order.noLine", { id }), wrong);
    const here = hereOf(line);
    // Two people look at the same order, and one of them was faster.
    if (some.some(({ of = here }) => of !== here))
      return yield* staffRefusal("condition", forStaff.said("order.changed"));
    if (some.reduce((sum, { quantity }) => sum + quantity, 0) > here) {
      const says = forStaff.said("order.tooMany", { most: String(here), thing: nameOfThing(line) });
      return yield* staffRefusal("condition", says, wrong);
    }
  }
});
