import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** Active checkout and business reservations. The key names a stock item or a promotion. */
export const heldByOthers = Effect.fnUntraced(function* (
  kind: "stock" | "code",
  key: string,
  order: string | null,
  which: "all" | "older" = "all",
) {
  const { sql } = yield* Database;
  const older = sql`AND o.rowid < (SELECT rowid FROM shop_orders WHERE id = ${order})`;
  const now = yield* Clock.currentTimeMillis;
  const drafts = sql`coalesce((SELECT sum(x.amount) FROM shop_holds x JOIN shop_orders o ON o.id = x.order_id
    WHERE x.kind = ${kind} AND x.key = ${sql.literal(key)}
      AND o.held_until > ${now} AND o.id <> ${order ?? ""} ${which === "older" ? older : sql``}), 0)`;
  if (kind === "code") return drafts;
  return sql`(${drafts} + coalesce((SELECT sum(r.units) FROM shop_reservations r
    WHERE r.item=${sql.literal(key)} AND r.until>${now} AND r.released IS NULL),0))`;
});
