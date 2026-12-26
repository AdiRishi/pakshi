import { Call, Database, Events } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { StockReason } from "./reasons.ts";
import { checkWarnings } from "./warnings.ts";

/*
 * Only this file changes how many there are, and it writes down why. Everything here gives statements for
 * the transaction of whoever calls it. The number is what buyers can still have: a placed order has taken
 * its things already, and they wait on the shelf. Something that never runs out has none, and stays so.
 */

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
}

/** Adds to what there is, or takes off below zero. */
export const moveStock = Effect.fnUntraced(function* (
  pieces: readonly Pieces[],
  { reason, order, note, once }: Because,
) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const { save } = yield* Events;
  const totals = new Map<string, number>();
  for (const { variant, units } of pieces)
    if (variant !== null) totals.set(variant, (totals.get(variant) ?? 0) + units);
  if (!totals.size) return [];
  const events = yield* Effect.forEach(totals, ([variant, units]) =>
    save("stock.changed", { variant, units, reason, orderId: order ?? null }),
  );
  const list = JSON.stringify([...totals]);
  const moved = sql`(SELECT value ->> 0 AS variant, value ->> 1 AS units
    FROM json_each(${list}))`;
  const unlimited = sql`v.stock IS NULL AND ${reason} <> 'endless'`;
  return [
    sql<object>`UPDATE shop_variants SET stock = stock + m.units FROM ${moved} m
      WHERE id = m.variant`,
    yield* checkWarnings(sql`id IN (SELECT value ->> 0 FROM json_each(${list}))`),
    sql<object>`INSERT INTO shop_stock_moves
        (variant, units, unlimited_units, free, reason, order_id, note, once, at, by)
      SELECT v.id, iif(${unlimited}, 0, m.units), iif(${unlimited}, m.units, NULL),
        v.stock, ${reason}, ${order ?? null}, ${note?.trim() || null},
        ${once ?? null}, ${yield* Clock.currentTimeMillis}, ${staff?.name ?? null}
      FROM ${moved} m JOIN shop_variants v ON v.id = m.variant`,
    ...events.flat(),
  ];
});

interface ForOrder<Reason extends StockReason> {
  readonly reason: Reason;
  readonly order: string;
}
const some = (pieces: readonly Pieces[]) => pieces.filter(({ units }) => units !== 0);

/**
 * Takes them for an order, also more than there are: then buyers have paid for some that are missing.
 */
export const takeStock = (pieces: readonly Pieces[], because: ForOrder<"ordered" | "parcel">) =>
  moveStock(
    some(pieces).map(({ variant, units }) => ({ variant, units: -units })),
    because,
  );

/** They can be sold again. */
export const giveBack = (
  pieces: readonly Pieces[],
  because: ForOrder<"cancelled" | "returned" | "parcel">,
) => moveStock(some(pieces), because);
