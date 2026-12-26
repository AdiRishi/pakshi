import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database } from "../database/database.ts";
import { Refusal } from "../refusal.ts";
import {
  fingerprint,
  partsAfter,
  readCursor,
  writeCursor,
  type Order,
  type Part,
} from "./cursor.ts";
import { digestOf, rowKey, writeSeen } from "./seen.ts";
import { mostChosen } from "./selection.ts";

const usual = 50;
const mostAtOnce = 100;

/** For what somebody else asks for. Pakshi's own code may read more at once. */
export const checkLimit = Effect.fnUntraced(function* (limit = usual) {
  if (limit < 1 || limit > mostAtOnce)
    return yield* new Refusal({
      code: "invalid",
      message: `limit is ${limit}, and can be from 1 to ${mostAtOnce}.`,
      fix: "Use nextCursor for the rest, or all().",
    });
  return limit;
});

/** SQL with a `?` for each value. */
interface Condition {
  readonly text: string;
  readonly values: readonly unknown[];
}

export interface PageAsked {
  readonly columns: string;
  /** The table, with a name for it if the rest uses one. */
  readonly from: string;
  readonly where: Condition;
  /** The last one tells any two rows apart, and is never empty. */
  readonly order: readonly Order[];
  readonly limit: number;
  readonly cursor: string | null;
  readonly total?: boolean | undefined;
  /** What makes this list another one than the next, so that a cursor can't change it. */
  readonly list: readonly Json[];
}

interface Counted {
  readonly total: number | null;
  /** What tells them apart, of as many as somebody can choose at once. */
  readonly keys: string;
}
const readKeys = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export const inOrder = (order: readonly Order[]) =>
  order.map(({ value, direction }) => `${value} ${direction}`).join(", ");

/** One page. A row that is added while somebody turns the pages never repeats or hides another. */
export const readPage = <Row extends object>({
  columns,
  from,
  where,
  order,
  limit,
  cursor,
  total = false,
  list,
}: PageAsked) =>
  Effect.gen(function* () {
    const { sql, batch } = yield* Database;
    const query = yield* fingerprint(list);
    const whole: Part = { text: "1", values: [], order };
    const parts =
      cursor === null ? [whole] : partsAfter(order, yield* readCursor(cursor, query, order));
    const keys = order.map(({ value }, index) => `${value} AS key${index}`).join(", ");
    type Keyed = Row & { readonly [key: `key${number}`]: string | number | null };
    const reading = parts.map((part) =>
      sql.unsafe<Keyed>(
        `SELECT ${columns}, ${keys} FROM ${from} WHERE ${where.text} AND ${part.text}
          ORDER BY ${inOrder(part.order)} LIMIT ${limit + 1}`,
        [...where.values, ...part.values],
      ),
    );
    const counting = sql.unsafe<Counted>(
      total
        ? `SELECT count(*) AS total, json_group_array(key) FILTER (WHERE number <= ${mostChosen}) AS keys
            FROM (SELECT ${rowKey(order)} AS key, row_number() OVER () AS number
              FROM ${from} WHERE ${where.text})`
        : "SELECT NULL AS total, '[]' AS keys",
      total ? where.values : [],
    );
    // Together, so that the number and the rows are of the same moment.
    const [[counted], ...found] = yield* batch([counting, ...reading]).pipe(
      Effect.catchTag("RuleBroken", Effect.die),
    );
    const all = found.flat();
    const rows = all.slice(0, limit);
    const last = rows.at(-1);
    const nextCursor =
      last && all.length > limit
        ? yield* writeCursor(
            query,
            order.map((_, index) => last[`key${index}`] ?? null),
          )
        : null;
    // Afterwards, so that nothing on this page is newer than that.
    const readAt = yield* Clock.currentTimeMillis;
    const digest = yield* digestOf(readKeys(counted?.keys ?? "[]"));
    const seen = total ? writeSeen({ readAt, digest }) : null;
    return { rows, nextCursor, total: counted?.total ?? null, seen };
  });
