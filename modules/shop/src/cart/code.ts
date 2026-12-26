import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { heldByOthers } from "../catalogue/stock.ts";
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

/**
 * Codes with their row, which `where` finds with ORDER BY and LIMIT. One with a limit counts whoever
 * is paying with it now as well, but for one order.
 */
export const findCodes = Effect.fnUntraced(function* (
  where: Statement<object>,
  order: string | null = null,
) {
  const { sql } = yield* Database;
  const rows = yield* sql<CodeRow>`SELECT c.*,
      CASE WHEN c.most IS NULL THEN 0 ELSE ${yield* heldByOthers("code", "c.code", order)} END AS paying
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
