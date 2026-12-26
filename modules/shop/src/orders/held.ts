import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** How much other drafts than this one keep now. `key` is the column of the variant or the code. */
export const heldByOthers = Effect.fnUntraced(function* (
  kind: "stock" | "code",
  key: string,
  order: string | null,
  which: "all" | "older" = "all",
) {
  const { sql } = yield* Database;
  const older = sql`AND o.rowid < (SELECT rowid FROM shop_orders WHERE id = ${order})`;
  return sql`coalesce((SELECT sum(x.amount) FROM shop_holds x JOIN shop_orders o ON o.id = x.order_id
    WHERE x.kind = ${kind} AND x.key = ${sql.literal(key)}
      AND o.held_until > ${yield* Clock.currentTimeMillis} AND o.id <> ${order ?? ""} ${which === "older" ? older : sql``}), 0)`;
});
