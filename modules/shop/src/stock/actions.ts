import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

/** Record the original staff decision in the transaction that applies it. */
export const alreadyApplied = Effect.fnUntraced(function* (
  once: string,
  decision: readonly unknown[],
) {
  const { sql } = yield* Database;
  const request = JSON.stringify(decision);
  const [saved] = yield* sql`INSERT INTO shop_stock_actions ${sql.insert({ once, request })}
    ON CONFLICT DO NOTHING RETURNING once`;
  if (saved) return false;
  const [same] =
    yield* sql`SELECT 1 FROM shop_stock_actions WHERE once=${once} AND request=${request}`;
  if (!same) return yield* staffRefusal("condition", forStaff.said("stock.otherOnce"));
  return true;
});
