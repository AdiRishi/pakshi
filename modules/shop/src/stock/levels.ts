import { nameOfThing } from "@repo/definition/values";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, isOneOf, mayDo, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import type { stock } from "../contract/stock.ts";
import { carryOut } from "../orders/carry-out.ts";
import { heldByOthers } from "../orders/held.ts";
import { forStaff } from "../texts/staff/index.ts";
import { stockOnce } from "./actions.ts";
import { moveStock } from "./change.ts";
import { advanceSales, plannedSales } from "./free.ts";
import { locationById } from "./locations.ts";
import { presentStanding, standingOf } from "./standing.ts";

const readId = rowsOf(Schema.Struct({ id: Schema.String }));
export const createItem = Effect.fn("stock.createItem")(function* ({
  name,
  once,
}: InputOf<typeof stock, "create_item">) {
  const { sql } = yield* Database;
  return yield* stockOnce(
    once,
    ["create", name],
    Effect.gen(function* () {
      const id = crypto.randomUUID();
      yield* sql`INSERT INTO shop_items ${sql.insert({ id, name, created_by: once })}`;
      yield* sql`INSERT INTO shop_levels (item,location) VALUES (${id},'main')`;
      return { id };
    }),
    Effect.map(readId(sql`SELECT id FROM shop_items WHERE created_by=${once}`), ([item]) => item!),
  );
});

const readItems = rowsOf(
  Schema.Struct({
    id: Schema.String,
    name: Schema.NullOr(Schema.String),
    free: Schema.NullOr(Schema.Int),
    counted: Schema.BooleanFromBit,
    held: Schema.Int,
    promised: Schema.Int,
    advance: Schema.Int,
    sells: Schema.Int,
    usual: Schema.Int,
  }),
);
const readLevels = rowsOf(
  Schema.Struct({
    item: Schema.String,
    location: Schema.String,
    onShelf: Schema.Int,
    revision: Schema.Int,
    incoming: Schema.Int,
    inTransit: Schema.Int,
  }),
);
const readVariants = rowsOf(
  Schema.Struct({
    item: Schema.String,
    variant: Schema.String,
    product: Schema.String,
    units: Schema.Int,
    isOnSale: Schema.BooleanFromBit,
  }),
);

const withoutItem = <Row extends { readonly item: string }>(row: Row) => {
  const { item: _, ...rest } = row;
  return rest;
};

type Record = Effect.Success<ReturnType<typeof readItems>>[number];
type Shelf = Omit<Effect.Success<ReturnType<typeof readLevels>>[number], "item">;

/** Orders and then checkouts draw from the shelves in their order, so no piece is taken twice. */
function allot(
  { free, promised, held }: Pick<Record, "free" | "promised" | "held">,
  shelves: readonly Shelf[],
) {
  let toCommit = promised;
  let toHold = held;
  return shelves.map((shelf) => {
    const isCounted = shelf.revision > 0;
    if (free === null && shelf.location === "main")
      return {
        ...shelf,
        onShelf: null,
        available: null,
        committed: toCommit,
        held: toHold,
        isCounted,
      };
    const onHand = Math.max(0, shelf.onShelf);
    const committed = Math.min(toCommit, onHand);
    toCommit -= committed;
    const holding = Math.min(toHold, onHand - committed);
    toHold -= holding;
    return {
      ...shelf,
      committed,
      held: holding,
      isCounted,
      available: onHand - committed - holding,
    };
  });
}

const readStock = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const records = yield* readItems(sql`SELECT i.id,i.name,i.stock AS free,i.counted,
    ${yield* heldByOthers("stock", "i.id", null)} AS held,i.promised,
    ${yield* advanceSales} AS advance,${yield* plannedSales} AS sells,
    (SELECT low_at FROM shop_stock_settings) AS usual
    FROM shop_inventory i WHERE ${isOneOf(sql, "i.id", ids)}`);
  const shelves = yield* readLevels(sql`SELECT i.id AS item,l.id AS location,
    coalesce(s.on_shelf,0) AS onShelf,coalesce(s.revision,0) AS revision,
    (SELECT coalesce(sum(x.remaining),0) FROM shop_transfer_lines x JOIN shop_transfers t ON t.id=x.transfer
      WHERE x.item=i.id AND t.destination=l.id AND x.remaining>0) AS inTransit,
    (SELECT coalesce(sum(units),0) FROM shop_expected WHERE item=i.id AND location=l.id AND received IS NULL) AS incoming
    FROM shop_items i CROSS JOIN shop_locations l LEFT JOIN shop_levels s ON s.location=l.id AND s.item=i.id
    WHERE ${isOneOf(sql, "i.id", ids)} AND (l.active=1 OR s.item IS NOT NULL)
    ORDER BY l.id<>'main',l.id`);
  const byItem = Map.groupBy(shelves, ({ item }) => item);
  return records.map((record) => ({
    ...record,
    levels: allot(record, (byItem.get(record.id) ?? []).map(withoutItem)),
  }));
});

export const commitmentChanges = Effect.fnUntraced(function* (net: ReadonlyMap<string, number>) {
  const items = yield* presentItems([...net.keys()]);
  const changes: {
    item: string;
    itemName: string | null;
    location: string | null;
    units: number;
  }[] = [];
  for (const item of items) {
    const units = net.get(item.id) ?? 0;
    if (!units) continue;
    if (units < 0 && item.free !== null && item.free - item.held < -units)
      return yield* staffRefusal("full", forStaff.said("stock.notEnough"));
    const after = allot(
      { ...item, promised: item.promised - units },
      item.levels.map((level) => ({ ...level, onShelf: level.onShelf ?? 0 })),
    );
    const part = { item: item.id, itemName: item.name };
    let shortage = units;
    after.forEach(({ location, committed }, index) => {
      const delta = (item.levels[index]?.committed ?? 0) - committed;
      if (delta) changes.push({ ...part, location, units: delta });
      shortage -= delta;
    });
    if (shortage) changes.push({ ...part, location: null, units: shortage });
  }
  return changes;
});

/** What one item has on each shelf, for an operation that is about to change it. */
export const stockItem = Effect.fnUntraced(function* (id: string) {
  const [record] = yield* readStock([id]);
  return record ?? (yield* staffRefusal("not_found", forStaff.said("stock.noItem")));
});

/** The same with the names and pictures that staff know the items by, in the order of the IDs. */
export const presentItems = Effect.fnUntraced(function* (ids: readonly string[]) {
  if (!ids.length) return [];
  const { sql } = yield* Database;
  const variants =
    yield* readVariants(sql`SELECT c.item,c.variant,v.product,c.units,v.on_sale AS isOnSale
    FROM shop_components c JOIN shop_variants v ON v.id=c.variant
    WHERE ${isOneOf(sql, "c.item", ids)} ORDER BY v.product,v.place,v.id`);
  const users = Map.groupBy(variants, ({ item }) => item);
  const own = yield* presentStanding([...(yield* standingOf(ids)).values()]);
  const named = new Map(own.items.map((item) => [item.variant, item]));
  const found = new Map((yield* readStock(ids)).map((record) => [record.id, record]));
  return ids.flatMap((id) => {
    const record = found.get(id);
    if (!record) return [];
    const { usual, name, counted: isCounted, ...stock } = record;
    const variant = named.get(id);
    const lowAt = variant?.lowAt ?? null;
    const used = (users.get(id) ?? []).map(withoutItem);
    return [
      {
        ...stock,
        name: name ?? (variant?.title ? nameOfThing(variant) : null),
        sku: variant?.sku ?? null,
        image: variant?.image ?? null,
        isCounted,
        lowAt,
        isLow:
          isCounted &&
          stock.free !== null &&
          stock.free < (lowAt ?? usual) &&
          used.some(({ isOnSale }) => isOnSale),
        variants: used,
      },
    ];
  });
});

export const inventoryItem = Effect.fn("stock.item")(function* ({
  item,
}: InputOf<typeof stock, "item">) {
  const [found] = yield* presentItems([item]);
  return found ?? (yield* staffRefusal("not_found", forStaff.said("stock.noItem")));
});

export const activeLocation = Effect.fnUntraced(function* (id: string) {
  if (!(yield* locationById(id))?.active)
    return yield* staffRefusal("condition", forStaff.said("stock.noLocation"));
});

export const countLevel = Effect.fn("stock.countLevel")(function* ({
  once,
  item,
  location,
  revision,
  units,
  note,
}: InputOf<typeof stock, "count_level">) {
  return yield* stockOnce(
    once,
    ["level", item, location, revision, units, note],
    Effect.gen(function* () {
      yield* activeLocation(location);
      const current = yield* stockItem(item);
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
    }),
    Effect.void,
  );
});

export const adjustLevel = Effect.fn("stock.adjust")(function* ({
  once,
  location,
  reason,
  lines,
  note,
}: InputOf<typeof stock, "adjust">) {
  if (new Set(lines.map(({ item }) => item)).size < lines.length)
    return yield* staffRefusal("invalid", forStaff.said("stock.twice"));
  const pieces = lines.map(({ item, units }) => [item, units]);
  return yield* stockOnce(
    once,
    ["adjust", location, reason, pieces, note],
    Effect.gen(function* () {
      yield* activeLocation(location);
      for (const { item, units } of lines) {
        const { free, levels } = yield* stockItem(item);
        if (free === null) return yield* staffRefusal("condition", forStaff.said("stock.tracking"));
        // What somebody sold elsewhere is gone, whatever the number said. The rest was there to be seen.
        const onShelf = levels.find((level) => level.location === location)?.onShelf ?? 0;
        if ((reason === "damaged" || reason === "lost") && onShelf < units)
          return yield* staffRefusal("condition", forStaff.said("stock.gone"));
      }
      const sign = reason === "received" ? 1 : -1;
      yield* carryOut(
        yield* moveStock(
          lines.map(({ item, units }) => ({ variant: item, units: sign * units })),
          { reason, location, once, note },
        ),
      );
    }),
    Effect.void,
  );
});

const readCommitted = rowsOf(
  Schema.Struct({
    id: Schema.String,
    number: Schema.NullOr(Schema.String),
    name: Schema.NullOr(Schema.String),
    at: Schema.Int,
    units: Schema.Int,
  }),
);

export const commitments = Effect.fn("stock.commitments")(function* ({
  item,
}: InputOf<typeof stock, "commitments">) {
  const { sql } = yield* Database;
  if (!mayDo((yield* Call).staff, "orders.read")) return [];
  return yield* readCommitted(sql`SELECT o.id,o.reference AS number,o.name,
    coalesce(o.placed_at,o.updated_at) AS at,
    sum(c.units) AS units
    FROM shop_commitments c JOIN shop_order_details o ON o.id=c.order_id
    WHERE c.item=${item} GROUP BY o.id ORDER BY at,o.number LIMIT 100`);
});

/** Draw pieces in the same order as the staff allocation, and receive unassigned returns at main. */
export const applyFulfilment = (sql: SqlClient, order: string, departing?: string) => {
  const changes = sql`WITH balances AS MATERIALIZED (
    SELECT id,stock+promised AS remaining FROM shop_inventory
    WHERE id IN (SELECT item FROM shop_order_components WHERE order_id=${order}) AND stock IS NOT NULL
  ), shelves AS MATERIALIZED (
    SELECT l.item,l.location,l.on_shelf,
      sum(l.on_shelf) OVER (PARTITION BY l.item) - b.remaining AS leaving,
      sum(max(0,l.on_shelf)) OVER (PARTITION BY l.item ORDER BY l.location<>'main',l.location
        ROWS UNBOUNDED PRECEDING) - max(0,l.on_shelf) AS earlier
    FROM balances b JOIN shop_levels l ON l.item=b.id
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

/** Reverting a pick restores each shelf. Customer returns use the chosen receiving location. */
export const revertPick = (sql: SqlClient, parcel: string) => [
  sql<object>`UPDATE shop_levels AS l SET on_shelf=l.on_shelf+p.units,revision=l.revision+1
    FROM shop_parcel_stock p JOIN shop_locations s ON s.id=p.location
      JOIN shop_items i ON i.id=p.item
    WHERE p.parcel=${parcel} AND p.item=l.item AND p.location=l.location
      AND s.active=1 AND i.stock IS NOT NULL`,
  sql<object>`DELETE FROM shop_parcel_stock WHERE parcel=${parcel}`,
];
