import { refuseIf } from "@repo/data";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

/*
 * Only this file changes how many there are. Everything here gives statements for the transaction of
 * whoever calls it. Something that nobody counts has no number, and stays so.
 */

/** So many of a variant. A line that isn't a thing, such as the delivery, has none. */
interface Pieces {
  readonly variant: string | null;
  readonly units: number;
}

const add = Effect.fnUntraced(function* (pieces: readonly Pieces[], sign: 1 | -1) {
  const { sql } = yield* Database;
  return pieces.map(
    ({ variant, units }) => sql<object>`UPDATE shop_variants SET stock = stock + ${sign * units}
      WHERE id = ${variant}`,
  );
});

/** Takes them for an order, also more than there are: then buyers have paid for some that are missing. */
export const takeStock = (pieces: readonly Pieces[]) => add(pieces, -1);

/** They can be sold again. */
export const giveBack = (pieces: readonly Pieces[]) => add(pieces, 1);

const bought = staffRefusal("condition", forStaff.said("stock.bought"));

/** Somebody saw `from` and says that it is `to`. Empty is something that never runs out. */
export const correctStock = Effect.fnUntraced(function* (
  variant: string,
  from: number | null,
  to: number | null,
) {
  const { sql } = yield* Database;
  if (from === null || to === null)
    return [sql<object>`UPDATE shop_variants SET stock = ${to}, counted = 1 WHERE id = ${variant}`];
  const refuse = yield* refuseIf;
  return [
    refuse(
      bought,
      sql`SELECT 1 FROM shop_variants WHERE id = ${variant} AND ${to - from} < 0
        AND stock + ${to - from} < 0`,
    ),
    // It is empty if a colleague stopped counting these, and stays so.
    sql<object>`UPDATE shop_variants SET stock = stock + ${to - from}, counted = 1
      WHERE id = ${variant}`,
  ];
});
