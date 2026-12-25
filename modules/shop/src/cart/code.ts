import { refuseIf } from "@repo/data";
import { Database, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Code } from "../rules/codes.ts";
import type { Discount } from "../rules/totals.ts";

export interface CodeRow {
  readonly code: string;
  readonly currency: string;
  readonly percent: number | null;
  readonly amount: number | null;
  readonly least: number;
  readonly starts: number | null;
  readonly ends: number | null;
  readonly most: number | null;
  readonly used: number;
}

export const takesOf = ({ percent, amount }: Pick<CodeRow, "percent" | "amount">): Discount =>
  percent === null ? { amount: amount ?? 0 } : { percent };

/** Orders `o` that somebody pays with a code now. They have it before anybody else. */
const paying = "o.state IN ('open', 'processing') AND o.pays_until > ?";

/** How many others are paying with a code now, for one order. */
const countPaying = Effect.fnUntraced(function* (code: string, order: string | null) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [row] = yield* sql.unsafe<{ count: number }>(
    `SELECT count(*) AS count FROM shop_orders o WHERE o.code = ? AND o.id <> ? AND ${paying}`,
    [code, order ?? "", now],
  );
  return row?.count ?? 0;
});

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

/** A code by its name in capitals, as somebody who has this order can use it. */
export const findCode = Effect.fnUntraced(function* (
  name: string,
  currency: string,
  order: string | null,
) {
  const { sql } = yield* Database;
  const [row] = yield* sql<CodeRow>`SELECT * FROM shop_codes
    WHERE code = ${name} AND currency = ${currency}`;
  if (!row) return null;
  return {
    takes: takesOf(row),
    least: row.least,
    from: row.starts,
    until: row.ends,
    most: row.most,
    used: row.used + (row.most === null ? 0 : yield* countPaying(name, order)),
  } satisfies Code;
});
