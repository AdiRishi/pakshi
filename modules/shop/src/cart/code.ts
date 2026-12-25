import { Database } from "@repo/runtime";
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

/** How many others are paying with a code now, for one order. */
const countPaying = Effect.fnUntraced(function* (code: string, order: string | null) {
  const { sql } = yield* Database;
  const [row] = yield* sql<{ count: number }>`SELECT count(*) AS count FROM shop_orders o
    WHERE o.code = ${code} AND o.state IN ('open', 'processing') AND o.id <> ${order ?? ""}
      AND EXISTS (SELECT 1 FROM shop_held h
        WHERE h.order_id = o.id AND h.until > ${yield* Clock.currentTimeMillis})`;
  return row?.count ?? 0;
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
