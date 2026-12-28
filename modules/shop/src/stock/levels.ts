import type { InputOf } from "@repo/module/contract";
import { Database, Refusal, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import type { stock } from "../contract/stock.ts";
import { carryOut } from "../orders/carry-out.ts";
import { heldByOthers } from "../orders/held.ts";
import { forStaff } from "../texts/staff/index.ts";
import { alreadyApplied } from "./actions.ts";
import { moveStock } from "./change.ts";
import { locationById } from "./locations.ts";

const readId = rowsOf(Schema.Struct({ id: Schema.String }));
export const createItem = Effect.fn("stock.createItem")(function* ({
  name,
  once,
}: InputOf<typeof stock, "create_item">) {
  const { sql } = yield* Database;
  if (yield* alreadyApplied(once, ["create", name])) {
    const [item] = yield* readId(sql`SELECT id FROM shop_items WHERE created_by=${once}`);
    return item!;
  }
  const id = crypto.randomUUID();
  yield* sql`INSERT INTO shop_items ${sql.insert({ id, name, created_by: once })}`;
  yield* sql`INSERT INTO shop_levels (item,location) VALUES (${id},'main')`;
  return { id };
});

const readItem = rowsOf(
  Schema.Struct({
    id: Schema.String,
    name: Schema.NullOr(Schema.String),
    free: Schema.NullOr(Schema.Int),
    held: Schema.Int,
    promised: Schema.Int,
  }),
);
const readLevels = rowsOf(
  Schema.Struct({
    location: Schema.String,
    onShelf: Schema.Int,
    revision: Schema.Int,
    incoming: Schema.Int,
    inTransit: Schema.Int,
  }),
);
const readVariants = rowsOf(
  Schema.Struct({ variant: Schema.String, product: Schema.String, units: Schema.Int }),
);

export const inventoryItem = Effect.fn("stock.item")(function* ({
  item,
}: InputOf<typeof stock, "item">) {
  const { sql } = yield* Database;
  const [record] = yield* readItem(sql`SELECT i.id,coalesce(i.name,v.title) AS name,i.stock AS free,
    ${yield* heldByOthers("stock", "i.id", null)} AS held,i.promised
    FROM shop_inventory i LEFT JOIN shop_variants v ON v.id=i.id WHERE i.id=${item}`);
  if (!record)
    return yield* new Refusal({ code: "not_found", message: "Choose an existing stock item." });
  const variants = yield* readVariants(sql`SELECT c.variant,v.product,c.units FROM shop_components c
    JOIN shop_variants v ON v.id=c.variant WHERE item=${item} ORDER BY v.product,v.place,v.id`);
  const rows = yield* readLevels(sql`SELECT l.id AS location, coalesce(s.on_shelf,0) AS onShelf,
    coalesce(s.revision,0) AS revision,
    (SELECT coalesce(sum(x.remaining),0) FROM shop_transfer_lines x JOIN shop_transfers t ON t.id=x.transfer
      WHERE x.item=${item} AND t.destination=l.id AND x.remaining>0) AS inTransit,
    (SELECT coalesce(sum(units),0) FROM shop_expected WHERE item=${item} AND location=l.id AND received IS NULL) AS incoming
    FROM shop_locations l LEFT JOIN shop_levels s ON s.location=l.id AND s.item=${item}
    WHERE l.active=1 OR s.item IS NOT NULL ORDER BY l.id<>'main',l.id`);
  let promised = record.promised;
  let reserved = record.held;
  const levels = rows.map((row) => {
    const isCounted = row.revision > 0;
    if (record.free === null && row.location === "main")
      return {
        ...row,
        onShelf: null,
        available: null,
        committed: promised,
        held: reserved,
        isCounted,
      };
    const onHand = Math.max(0, row.onShelf);
    const committed = Math.min(promised, onHand);
    promised -= committed;
    const held = Math.min(reserved, onHand - committed);
    reserved -= held;
    return { ...row, committed, held, isCounted, available: onHand - committed - held };
  });
  return { ...record, variants, levels };
});

export const activeLocation = Effect.fnUntraced(function* (id: string) {
  if (!(yield* locationById(id))?.active)
    return yield* new Refusal({ code: "condition", message: "Choose an active stock location." });
});

export const countLevel = Effect.fn("stock.countLevel")(function* ({
  once,
  item,
  location,
  revision,
  units,
  note,
}: InputOf<typeof stock, "count_level">) {
  if (yield* alreadyApplied(once, ["level", item, location, revision, units, note])) return;
  yield* activeLocation(location);
  const current = yield* inventoryItem({ item });
  if (current.free === null)
    return yield* staffRefusal("condition", forStaff.said("stock.tracking"));
  const level = current.levels.find((l) => l.location === location);
  if (!level || level.revision !== revision)
    return yield* staffRefusal("condition", forStaff.said("stock.changed"));
  const { sql } = yield* Database;
  yield* sql`UPDATE shop_items SET revision=revision+1 WHERE id=${item}`;
  yield* carryOut(
    yield* moveStock([{ variant: item, units: units - (level.onShelf ?? 0) }], {
      reason: "counted",
      location,
      once,
      note,
    }),
  );
});

/**
 * Placement changes free and promised in opposite directions. Dispatch reduces promised alone.
 * Draw physical pieces in the same order as the staff allocation, and receive returns at main.
 */
export const applyFulfilment = (sql: SqlClient, order: string, departing?: string) => {
  const changes = sql`WITH shelves AS MATERIALIZED (
    SELECT l.item,l.location,l.on_shelf,
      sum(l.on_shelf) OVER (PARTITION BY l.item) - (i.stock+i.promised) AS leaving,
      sum(max(0,l.on_shelf)) OVER (PARTITION BY l.item ORDER BY l.location<>'main',l.location
        ROWS UNBOUNDED PRECEDING) - max(0,l.on_shelf) AS earlier
    FROM shop_levels l JOIN shop_inventory i ON i.id=l.item
    WHERE l.item IN (SELECT item FROM shop_order_components WHERE order_id=${order}) AND i.stock IS NOT NULL
  ), changes AS (
    SELECT item,location,CASE WHEN leaving<0 AND location='main' THEN -leaving
      ELSE -min(max(0,on_shelf),max(0,leaving-earlier)) END AS delta FROM shelves
  )`;
  return [
    ...(departing
      ? [
          sql<object>`${changes}
      INSERT INTO shop_parcel_stock(parcel,item,location,units)
      SELECT ${departing},item,location,-delta FROM changes WHERE delta<0`,
        ]
      : []),
    sql<object>`${changes}
      UPDATE shop_levels AS l SET on_shelf=l.on_shelf+c.delta,revision=l.revision+1
      FROM changes c WHERE c.item=l.item AND c.location=l.location AND c.delta<>0`,
  ];
};

/** Reverting a pick restores each shelf. Returns from customers instead arrive at main. */
export const revertPick = (sql: SqlClient, parcel: string) => [
  sql<object>`UPDATE shop_levels AS l SET on_shelf=l.on_shelf+p.units,revision=l.revision+1
    FROM shop_parcel_stock p JOIN shop_locations s ON s.id=p.location
      JOIN shop_items i ON i.id=p.item
    WHERE p.parcel=${parcel} AND p.item=l.item AND p.location=l.location
      AND s.active=1 AND i.stock IS NOT NULL`,
  sql<object>`DELETE FROM shop_parcel_stock WHERE parcel=${parcel}`,
];
