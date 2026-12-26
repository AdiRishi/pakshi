import { orRefuse } from "@repo/data";
import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { takeVariants } from "../catalogue/variants.ts";
import type { stock } from "../contract/stock.ts";
import { carryOut } from "../orders/carry-out.ts";
import { forStaff } from "../texts/staff/index.ts";
import { moveStock } from "./change.ts";
import { stockReasons, type takenOut } from "./reasons.ts";
import { standingOf } from "./standing.ts";

/* What staff and the site's code say about the shelf. Each runs in one transaction. */

const readMoves = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    units: Schema.Int,
    reason: Schema.Literals(stockReasons),
  }),
);
type Move = Effect.Success<ReturnType<typeof readMoves>>[number];

/** Whether this was done already. Whoever says something else under the same name hears that. */
const isDone = Effect.fnUntraced(function* (
  once: string,
  wanted: ReadonlyMap<string, (move: Move) => boolean>,
) {
  const { sql } = yield* Database;
  const done = yield* readMoves(
    sql`SELECT variant, coalesce(unlimited_units, units) AS units, reason
      FROM shop_stock_moves WHERE once = ${once}`,
  );
  if (!done.length) return false;
  const isSame =
    done.length === wanted.size && done.every((move) => wanted.get(move.variant)?.(move));
  return isSame || (yield* staffRefusal("condition", forStaff.said("stock.otherOnce")));
});

export const countStock = Effect.fn("stock.count")(function* ({
  once,
  note,
  changes,
}: InputOf<typeof stock, "count">) {
  const { sql, batch } = yield* Database;
  const wanted = new Map(
    changes.map(({ variant, from, to }) => [
      variant,
      ({ units, reason }: Move) =>
        to === null
          ? reason === "endless"
          : reason === "counted" && (from === null || units === to - from),
    ]),
  );
  if (wanted.size < changes.length)
    return yield* staffRefusal("invalid", forStaff.said("stock.twice"));
  if (yield* isDone(once, wanted)) return;

  const known = JSON.stringify(changes.map(({ product, variant }) => [product, variant]));
  yield* batch(
    yield* takeVariants(
      sql`SELECT value ->> 0 AS product, value ->> 1 AS variant FROM json_each(${known})`,
    ),
  ).pipe(Effect.catchTag("RuleBroken", orRefuse));
  const standing = yield* standingOf(changes.map(({ variant }) => variant));
  for (const { variant, revision, from, to } of changes) {
    const { free, onShelf, promised, incoming, revision: current } = standing.get(variant)!;
    if (revision !== current || (from === null) !== (onShelf === null))
      return yield* staffRefusal("condition", forStaff.said("stock.changed"));
    if (to === null && incoming > 0)
      return yield* staffRefusal("condition", forStaff.said("stock.tracking"));
    const units = to === null ? -(free ?? 0) : to - (from ?? promised);
    if (to !== null && onShelf !== null && units < 0 && onShelf + units < 0)
      return yield* staffRefusal("condition", forStaff.said("stock.gone"));
    yield* carryOut([
      sql`UPDATE shop_variants SET stock = ${to === null ? null : (free ?? 0)}, counted = 1,
        count_revision = count_revision + 1 WHERE id = ${variant}`,
      ...(yield* moveStock([{ variant, units }], {
        reason: to === null ? "endless" : "counted",
        note,
        once,
      })),
    ]);
  }
});

type Things = InputOf<typeof stock, "receive">["things"];
interface Moved extends Omit<InputOf<typeof stock, "receive">, "things"> {
  readonly reason: "received" | (typeof takenOut)[number];
  readonly things: Things;
}

const move = Effect.fnUntraced(function* ({ once, note, reason, things }: Moved) {
  const { sql } = yield* Database;
  const sign = reason === "received" ? 1 : -1;
  const pieces = [...Map.groupBy(things, ({ variant }) => variant)].map(([variant, some]) => ({
    variant,
    units: sign * some.reduce((sum, { units }) => sum + units, 0),
  }));
  const wanted = new Map(
    pieces.map(({ variant, units }) => [
      variant,
      (done: Move) => done.reason === reason && done.units === units,
    ]),
  );
  if (yield* isDone(once, wanted)) return;

  const standing = yield* standingOf(pieces.map(({ variant }) => variant));
  for (const { variant, units } of pieces) {
    const now = standing.get(variant);
    if (!now)
      return yield* staffRefusal("not_found", forStaff.said("stock.noVariant", { id: variant }));
    // What somebody sold elsewhere is gone, whatever the number said. The rest was there to be seen.
    if (reason === "damaged" || reason === "lost")
      if (now.onShelf !== null && now.onShelf + units < 0)
        return yield* staffRefusal("condition", forStaff.said("stock.gone"));
  }
  yield* carryOut([
    sql`UPDATE shop_variants SET counted = 1
      WHERE ${isOneOf(sql, "id", [...wanted.keys()])}`,
    ...(yield* moveStock(pieces, { reason, note, once })),
  ]);
});

export const receiveStock = Effect.fn("stock.receive")((asked: InputOf<typeof stock, "receive">) =>
  move({ ...asked, reason: "received" }),
);
export const takeOutStock = Effect.fn("stock.takeOut")((asked: InputOf<typeof stock, "take_out">) =>
  move(asked),
);
