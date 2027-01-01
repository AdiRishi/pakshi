import { Database, type Evidence, recorded, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";

const readRequest = rowsOf(Schema.Struct({ request: Schema.String }));

/**
 * What staff decided under a key. The order of its parts is the one that sites have stored since their
 * first version. A new key is written before the work, because the rows of that refer to it.
 */
export const stockDecision = Effect.fnUntraced(function* (
  once: string,
  decision: readonly unknown[],
) {
  const { sql } = yield* Database;
  const request = JSON.stringify(decision);
  return {
    other: forStaff.said("stock.otherOnce"),
    find: Effect.map(
      readRequest(sql`SELECT request FROM shop_stock_actions WHERE once=${once}`),
      ([saved]) => saved && (saved.request === request ? "same" : "other"),
    ),
    save: sql`INSERT INTO shop_stock_actions ${sql.insert({ once, request })}`,
  } satisfies Evidence<unknown, unknown>;
});

/** Changes the stock a single time for each key. `repeat` is the first answer, if it says something. */
export const stockOnce = Effect.fnUntraced(function* <Output, E, R, E2, R2>(
  once: string,
  decision: readonly unknown[],
  perform: Effect.Effect<Output, E, R>,
  repeat: Effect.Effect<Output, E2, R2>,
) {
  return yield* recorded({ evidence: yield* stockDecision(once, decision), repeat, perform });
});
