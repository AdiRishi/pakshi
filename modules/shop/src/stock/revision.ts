import { Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { carryOut } from "../orders/carry-out.ts";
import { forStaff } from "../texts/staff/index.ts";
import { giveBack, takeStock } from "./change.ts";
import { commitmentChanges } from "./levels.ts";
import { readLocations } from "./locations.ts";

export const Part = Schema.Struct({
  variant: Schema.String,
  item: Schema.String,
  units: Schema.Int,
});
const parts = rowsOf(Part);
type Item = { readonly variant: string | null; readonly quantity: number };

export function stockDelta(before: readonly Item[], after: readonly Item[]) {
  const amounts = new Map<string, number>();
  for (const { variant, quantity } of before)
    if (variant) amounts.set(variant, (amounts.get(variant) ?? 0) - quantity);
  for (const { variant, quantity } of after)
    if (variant) amounts.set(variant, (amounts.get(variant) ?? 0) + quantity);
  return [...amounts]
    .filter(([, units]) => units !== 0)
    .map(([variant, units]) => ({ variant, units }));
}

type Delta = ReturnType<typeof stockDelta>;
export const reviewStock = Effect.fnUntraced(function* (order: string, delta: Delta) {
  const { sql } = yield* Database;
  const variants = JSON.stringify(delta.map((item) => item.variant));
  const frozen = yield* parts(sql`SELECT variant,item,units FROM shop_order_components
    WHERE order_id=${order} AND variant IN (SELECT value FROM json_each(${variants})) ORDER BY variant,item`);
  const current = yield* parts(sql`SELECT variant,item,units FROM shop_components
    WHERE variant IN (SELECT value FROM json_each(${variants})) ORDER BY variant,item`);
  const net = new Map<string, number>();
  const reserve: (typeof Part.Type)[] = [];
  for (const change of delta) {
    const existing = frozen.filter((part) => part.variant === change.variant);
    const components =
      change.units < 0 ? existing : current.filter((part) => part.variant === change.variant);
    if (!components.length)
      return yield* staffRefusal("condition", forStaff.said("stock.notEnough"));
    // All lines of the same variant share one frozen component list on an order.
    if (existing.length && !Equal.equals(existing, components))
      return yield* staffRefusal("condition", forStaff.said("stock.componentsChanged"));
    if (change.units > 0) reserve.push(...components);
    for (const { item, units } of components)
      net.set(item, (net.get(item) ?? 0) - units * change.units);
  }
  const names = new Map((yield* readLocations).map(({ id, name }) => [id, name]));
  const stock = (yield* commitmentChanges(net)).map((change) => ({
    ...change,
    name: change.location && (names.get(change.location) ?? null),
  }));
  return { stock, reserve, net };
});

export const swapStock = Effect.fnUntraced(function* (id: string, delta: Delta) {
  const { sql } = yield* Database;
  yield* sql`INSERT INTO shop_order_components(order_id,variant,item,units)
    SELECT ${id},variant,item,units FROM shop_components
    WHERE variant IN (SELECT value->>'variant' FROM json_each(${JSON.stringify(delta)}) WHERE value->>'units'>0)
    ON CONFLICT DO NOTHING`;
  yield* carryOut([
    ...(yield* giveBack(
      delta.flatMap(({ variant, units }) => (units < 0 ? [{ variant, units: -units }] : [])),
      {
        reason: "cancelled",
        order: id,
      },
    )),
    ...(yield* takeStock(
      delta.filter(({ units }) => units > 0),
      {
        reason: "ordered",
        order: id,
      },
    )),
    sql`DELETE FROM shop_order_components WHERE order_id=${id}
      AND NOT EXISTS (SELECT 1 FROM shop_order_lines WHERE order_id=${id} AND variant=shop_order_components.variant AND kind='item')`,
  ]);
});
