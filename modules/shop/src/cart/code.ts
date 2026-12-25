import { refuseIf } from "@repo/data";
import { Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { Code } from "../rules/codes.ts";

interface CodeRow {
  readonly code: string;
  readonly created_at: number;
  readonly percent: number | null;
  readonly amount: number | null;
  readonly least: number;
  readonly starts: number | null;
  readonly ends: number | null;
  readonly most: number | null;
  readonly used: number;
  readonly paying: number;
}

/** Orders `o` that somebody pays with a code now. They have it before anybody else. */
const paying = "o.state IN ('open', 'processing') AND o.pays_until > ?";

const usedUp = new Refusal({ code: "condition", message: "The code has been used up." });

/**
 * Stops a batch if others have used up the code of an order. Whoever is paying with it already
 * keeps it. It looks at the order as it was, so it comes before the statements that change it.
 */
export const refuseUsedUp = Effect.fnUntraced(function* (order: string, code: string | null) {
  const refuse = yield* refuseIf;
  const now = yield* Clock.currentTimeMillis;
  return refuse(
    usedUp,
    `SELECT 1 FROM shop_codes c WHERE c.code = ? AND c.most <= c.used + (
        SELECT count(*) FROM shop_orders o WHERE o.code = c.code AND o.id <> ? AND ${paying})
      AND NOT EXISTS (SELECT 1 FROM shop_orders o
        WHERE o.id = ? AND o.code = c.code AND ${paying})`,
    [code, order, now, order, now],
  );
});

/**
 * Codes with their row, which `where` finds with ORDER BY and LIMIT. One with a limit counts whoever
 * is paying with it now as well, but for one order.
 */
export const findCodes = Effect.fnUntraced(function* (
  where: Statement<object>,
  order: string | null = null,
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const paid = sql.unsafe<object>(
    `SELECT count(*) FROM shop_orders o WHERE o.code = c.code AND o.id <> ? AND ${paying}`,
    [order ?? "", now],
  );
  const rows = yield* sql<CodeRow>`SELECT c.*,
      CASE WHEN c.most IS NULL THEN 0 ELSE (${paid}) END AS paying
    FROM shop_codes c WHERE ${where}`;
  return rows.map(
    ({ code, created_at: createdAt, percent, amount, least, starts, ends, ...row }) => ({
      code,
      createdAt,
      takes: percent === null ? { amount: amount ?? 0 } : { percent },
      least,
      from: starts,
      until: ends,
      most: row.most,
      used: row.used + row.paying,
    }),
  ) satisfies readonly Code[];
});
