import { Call, Database, Events, rowsOf, isOneOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { refreshVariants } from "./components.ts";
import type { StockReason } from "./reasons.ts";

/** So many of a variant. A line that isn't a thing, such as the delivery, has none. */
export interface Pieces {
  readonly variant: string | null;
  readonly units: number;
}

interface Because {
  readonly reason: StockReason;
  readonly order?: string;
  readonly note?: string | null | undefined;
  /** Names what somebody did, so that the same again changes nothing. */
  readonly once?: string;
  readonly location?: string;
  readonly source?: string;
}

const readUnlimited = rowsOf(Schema.Struct({ id: Schema.String }));
const readParts = rowsOf(Schema.Struct({ item: Schema.String, units: Schema.Int }));

export const moveStock = Effect.fnUntraced(function* (
  pieces: readonly Pieces[],
  { reason, order, note, once, location, source }: Because,
) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const { save } = yield* Events;
  const totals = new Map<string, number>();
  if (order !== undefined) {
    const parts = yield* readParts(sql`SELECT c.item,sum((p.value->>'units')*c.units) AS units
      FROM json_each(${JSON.stringify(pieces)}) p JOIN shop_order_components c
        ON c.order_id=${order} AND c.variant=p.value->>'variant' GROUP BY c.item`);
    for (const { item, units } of parts) totals.set(item, units);
  } else {
    for (const { variant, units } of pieces)
      if (variant !== null) totals.set(variant, (totals.get(variant) ?? 0) + units);
  }
  if (!totals.size) return [];
  if (reason !== "counted" && reason !== "endless") {
    const unlimited = yield* readUnlimited(
      sql`SELECT id FROM shop_items WHERE stock IS NULL AND ${isOneOf(sql, "id", [...totals.keys()])}`,
    );
    for (const { id } of unlimited) totals.set(id, 0);
  }
  const events = yield* Effect.forEach(totals, ([item, units]) =>
    save("stock.changed", { item, units, reason, orderId: order ?? null }),
  );
  const list = JSON.stringify([...totals]);
  const moved = sql`(SELECT value ->> 0 AS item, value ->> 1 AS units
    FROM json_each(${list}))`;
  return [
    ...(order === undefined || location !== undefined
      ? [
          sql<object>`INSERT INTO shop_levels (item,location,on_shelf,revision)
        SELECT m.item,${location ?? "main"},iif(i.stock IS NULL,0,m.units),1 FROM ${moved} m
        JOIN shop_items i ON i.id=m.item WHERE m.units<>0 OR ${reason}<>'transfer_in'
        ON CONFLICT (item,location) DO UPDATE SET on_shelf=CASE
          WHEN ${reason}='endless' THEN 0 ELSE on_shelf+excluded.on_shelf END,
          revision=revision+1`,
        ]
      : []),
    ...(order === undefined
      ? [sql<object>`UPDATE shop_items SET counted=1 WHERE id IN(SELECT item FROM ${moved})`]
      : []),
    sql<object>`UPDATE shop_items SET stock = stock + m.units FROM ${moved} m
      WHERE id = m.item`,
    ...(yield* refreshVariants(
      sql`id IN (SELECT variant FROM shop_components WHERE item IN (SELECT value ->> 0 FROM json_each(${list})))`,
    )),
    sql<object>`INSERT INTO shop_stock_moves
        (item,location,source, units, free, reason, order_id, note, once, at, by)
      SELECT v.id, ${location ?? (order === undefined ? "main" : null)},${source ?? once ?? order ?? null}, m.units,
        v.stock, ${reason}, ${order ?? null}, ${note?.trim() || null},
        ${once ?? null}, ${yield* Clock.currentTimeMillis}, ${staff?.name ?? null}
      FROM ${moved} m JOIN shop_items v ON v.id = m.item`,
    ...events.flat(),
  ];
});

interface ForOrder<Reason extends StockReason> {
  readonly location?: string;
  readonly reason: Reason;
  readonly order: string;
}
const some = (pieces: readonly Pieces[]) => pieces.filter(({ units }) => units !== 0);

// Paid orders can exceed available stock. A negative balance records the shortage.
export const takeStock = (pieces: readonly Pieces[], because: ForOrder<"ordered" | "parcel">) =>
  moveStock(
    some(pieces).map(({ variant, units }) => ({ variant, units: -units })),
    because,
  );

export const giveBack = (
  pieces: readonly Pieces[],
  because: ForOrder<"cancelled" | "returned" | "parcel">,
) => moveStock(some(pieces), because);
