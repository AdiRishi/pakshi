import { Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Revision } from "../contract/revisions.ts";
import { carryOut } from "../orders/carry-out.ts";
import { forStaff } from "../texts/staff/index.ts";
import { giveBack, takeStock } from "./change.ts";
import { commitmentChanges } from "./levels.ts";
import { readLocations } from "./locations.ts";

const parts = rowsOf(Schema.Struct({ item: Schema.String, units: Schema.Int }));

export const reviewStock = Effect.fnUntraced(function* (
  order: string,
  original: string,
  replacement: string,
  quantity: number,
) {
  const { sql } = yield* Database;
  const committed = (variant: string) =>
    parts(sql`SELECT item, units FROM shop_order_components
    WHERE order_id=${order} AND variant=${variant} ORDER BY item`);
  const release = yield* committed(original);
  const reserve = yield* parts(sql`SELECT item, units FROM shop_components
    WHERE variant=${replacement} ORDER BY item`);
  const existing = yield* committed(replacement);
  // All lines of the same variant share one frozen component list on an order.
  if (existing.length && JSON.stringify(existing) !== JSON.stringify(reserve))
    return yield* staffRefusal("condition", forStaff.said("stock.componentsChanged"));
  if (!reserve.length) return yield* staffRefusal("condition", forStaff.said("stock.notEnough"));

  const net = new Map<string, number>();
  for (const { item, units } of release) net.set(item, units * quantity);
  for (const { item, units } of reserve) net.set(item, (net.get(item) ?? 0) - units * quantity);

  const names = new Map((yield* readLocations).map(({ id, name }) => [id, name]));
  const stock = (yield* commitmentChanges(net)).map((change) => ({
    ...change,
    name: change.location && (names.get(change.location) ?? null),
  }));
  return { stock, reserve };
});

export const swapStock = Effect.fnUntraced(function* ({ id, before, after }: Revision) {
  const { sql } = yield* Database;
  yield* sql`INSERT INTO shop_order_components(order_id,variant,item,units)
    SELECT ${id},variant,item,units FROM shop_components WHERE variant=${after.variant}
    ON CONFLICT DO NOTHING`;
  yield* carryOut([
    ...(yield* giveBack([{ variant: before.variant, units: before.quantity }], {
      reason: "cancelled",
      order: id,
    })),
    ...(yield* takeStock([{ variant: after.variant, units: after.quantity }], {
      reason: "ordered",
      order: id,
    })),
    sql`DELETE FROM shop_order_components WHERE order_id=${id} AND variant=${before.variant}
      AND NOT EXISTS (SELECT 1 FROM shop_order_lines WHERE order_id=${id} AND variant=${before.variant})`,
  ]);
});
