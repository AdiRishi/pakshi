import { orRefuse } from "@repo/data";
import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { takeVariants } from "../catalogue/variants.ts";
import type { stock } from "../contract/stock.ts";
import { carryOut } from "../orders/carry-out.ts";
import { forStaff } from "../texts/staff/index.ts";
import { alreadyApplied } from "./actions.ts";
import { moveStock } from "./change.ts";
import { requireOwnItems } from "./components.ts";
import type { takenOut } from "./reasons.ts";
import { standingOf } from "./standing.ts";

/* What staff and the site's code say about the shelf. Each runs in one transaction. */

export const countStock = Effect.fn("stock.count")(function* ({
  once,
  note,
  changes,
}: InputOf<typeof stock, "count">) {
  const { sql, batch } = yield* Database;
  if (new Set(changes.map(({ variant }) => variant)).size < changes.length)
    return yield* staffRefusal("invalid", forStaff.said("stock.twice"));
  const counts = changes.map(({ product, variant, revision, from, to }) => [
    variant,
    product,
    revision,
    from,
    to,
  ]);
  if (yield* alreadyApplied(once, ["count", note, counts])) return;

  yield* batch(yield* takeVariants(changes)).pipe(Effect.catchTag("RuleBroken", orRefuse));
  const variants = changes.map(({ variant }) => variant);
  yield* requireOwnItems(variants);
  const standing = yield* standingOf(variants);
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
      sql`UPDATE shop_items SET stock = ${to === null ? null : (free ?? 0)}, counted = 1,
        revision = revision + 1 WHERE id = ${variant}`,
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
  if (yield* alreadyApplied(once, [reason, note, pieces])) return;
  const variants = pieces.map(({ variant }) => variant);
  yield* requireOwnItems(variants);
  const standing = yield* standingOf(variants);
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
    sql`UPDATE shop_items SET counted = 1
      WHERE ${isOneOf(sql, "id", variants)}`,
    ...(yield* moveStock(pieces, { reason, note, once })),
  ]);
});

export const receiveStock = Effect.fn("stock.receive")((asked: InputOf<typeof stock, "receive">) =>
  move({ ...asked, reason: "received" }),
);
export const takeOutStock = Effect.fn("stock.takeOut")((asked: InputOf<typeof stock, "take_out">) =>
  move(asked),
);
