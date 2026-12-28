import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import { heldByOthers } from "../orders/held.ts";
import type { Code } from "../rules/codes.ts";

const codeFields = {
  id: Schema.String,
  market: Schema.String,
  currency: Schema.String,
  revision: Schema.Int,
  group_id: Schema.NullOr(Schema.String),
  combine_lists: Schema.BooleanFromBit,
  code: Schema.String,
  created_at: Schema.Int,
  least: Schema.Int,
  starts: Schema.NullOr(Schema.Int),
  ends: Schema.NullOr(Schema.Int),
  most: Schema.NullOr(Schema.Int),
  used: Schema.Int,
  paying: Schema.Int,
};
const readCodes = rowsOf(
  Schema.Union([
    Schema.Struct({ ...codeFields, percent: Schema.Int, amount: Schema.Null }),
    Schema.Struct({ ...codeFields, percent: Schema.Null, amount: Schema.Int }),
  ]),
);

export const redeemed = (sql: SqlClient) =>
  sql`(SELECT count(*) FROM shop_orders WHERE promotion_id = c.id AND status = 'placed')`;

/**
 * Codes with their row, which `where` finds with ORDER BY and LIMIT. One with a limit counts whoever
 * is paying with it now as well, but for one order.
 */
export const findCodes = Effect.fnUntraced(function* (
  where: Statement<object>,
  order: string | null = null,
) {
  const { sql } = yield* Database;
  const rows = yield* readCodes(sql`SELECT c.*, ${redeemed(sql)} AS used,
      CASE WHEN c.most IS NULL THEN 0 ELSE ${yield* heldByOthers("code", "c.id", order)} END AS paying
    FROM shop_codes c WHERE c.archived = 0 AND ${where}`);
  return rows.map(
    ({ code, created_at: createdAt, percent, amount, least, starts, ends, ...row }) => ({
      id: row.id,
      market: row.market,
      currency: row.currency,
      revision: row.revision,
      group: row.group_id,
      combineWithLists: row.combine_lists,
      code,
      createdAt,
      takes: percent === null ? { amount } : { percent },
      least,
      from: starts,
      until: ends,
      most: row.most,
      used: row.used + row.paying,
    }),
  ) satisfies readonly Code[];
});
