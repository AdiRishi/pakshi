import type { InputOf } from "@repo/module/contract";
import { Call, Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { stock } from "../contract/stock.ts";
import { heldByOthers } from "../orders/held.ts";
import { forStaff } from "../texts/staff/index.ts";
import { stockOnce } from "./actions.ts";
import { itemSupply } from "./free.ts";

export const reserve = Effect.fn("stock.reserve")(function* ({
  id,
  until,
  lines,
}: InputOf<typeof stock, "reserve">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  return yield* stockOnce(
    id,
    ["reserve", until, lines.map(({ variant, units }) => [variant, units])],
    Effect.gen(function* () {
      if (until <= now) return yield* staffRefusal("invalid", forStaff.said("stock.future"));
      const variants = [...new Set(lines.map((line) => line.variant))];
      const known = yield* sql`SELECT id FROM shop_variants WHERE ${isOneOf(sql, "id", variants)}`;
      if (known.length !== variants.length)
        return yield* staffRefusal("not_found", forStaff.said("stock.noVariants"));
      const by = (yield* Call).staff?.name ?? null;
      yield* sql`INSERT INTO shop_reservations(id,item,units,until,at,by)
    SELECT ${id},c.item,sum((value->>'units')*c.units),${until},${now},${by}
    FROM json_each(${JSON.stringify(lines)}) JOIN shop_components c ON c.variant=value->>'variant'
    GROUP BY c.item`;
      const [short] = yield* sql`SELECT 1 FROM shop_reservations r JOIN shop_items i ON i.id=r.item
    WHERE r.id=${id} AND ${yield* itemSupply}<${yield* heldByOthers("stock", "i.id", null)} LIMIT 1`;
      if (short) return yield* staffRefusal("full", forStaff.said("stock.notEnough"));
    }),
    Effect.void,
  );
});

export const release = Effect.fn("stock.release")(function* ({
  id,
}: InputOf<typeof stock, "release">) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [row] =
    yield* sql`UPDATE shop_reservations SET released=coalesce(released,min(until,${now}))
    WHERE id=${id} AND NOT EXISTS (SELECT 1 FROM shop_order_edits WHERE id=${id}) RETURNING item`;
  if (!row) return yield* staffRefusal("not_found", forStaff.said("stock.noReservation"));
});

const readReservations = rowsOf(
  Schema.Struct({
    id: Schema.String,
    by: Schema.NullOr(Schema.String),
    units: Schema.Int,
    at: Schema.Int,
    until: Schema.Int,
    forEdit: Schema.BooleanFromBit,
    status: Schema.Literals(["held", "expired", "released"]),
  }),
);

export const reservations = Effect.fn("stock.reservations")(function* ({
  item,
}: InputOf<typeof stock, "reservations">) {
  const { sql } = yield* Database;
  return yield* readReservations(sql`SELECT id,by,units,at,until,EXISTS (SELECT 1 FROM shop_order_edits e WHERE e.id=shop_reservations.id) AS forEdit,
    CASE WHEN released<until THEN 'released' WHEN until<=${yield* Clock.currentTimeMillis}
      THEN 'expired' ELSE 'held' END AS status
    FROM shop_reservations WHERE item=${item} ORDER BY at DESC,rowid DESC LIMIT 100`);
});
