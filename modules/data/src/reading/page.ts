import type { Json } from "@repo/definition/wire";
import { holdsMany } from "@repo/fields";
import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { comparable } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import {
  fingerprint,
  partsAfter,
  readCursor,
  writeCursor,
  type Order,
  type Part,
} from "./cursor.ts";
import type { SavedRow } from "./rows.ts";
import type { Condition } from "./scope.ts";

type OrderBy = DataInput<"data.list">["orderBy"];

export interface PageAsked {
  readonly collection: Collection;
  /** What to select from `e`, as SQL. */
  readonly columns: string;
  readonly wanted: Condition;
  readonly orderBy: OrderBy;
  /** What decides the order if nobody chooses one. The newest is first. */
  readonly newest: string;
  readonly limit: number;
  readonly cursor: string | null;
  /** Whether the reader may see private fields. A cursor holds the values that a list is sorted by. */
  readonly withPrivate: boolean;
  /** What else makes this list another one than the next, so that a cursor can't change it. */
  readonly list: readonly Json[];
}

const mostAtOnce = 100;

/** For what somebody else asks for. Pakshi's own code may read more at once. */
export const checkLimit = Effect.fnUntraced(function* (limit: number) {
  if (limit < 1 || limit > mostAtOnce)
    return yield* new Refusal({
      code: "invalid",
      message: `limit is ${limit}, and can be from 1 to ${mostAtOnce}.`,
      fix: "Use nextCursor for the rest, or all().",
    });
  return limit;
});

/**
 * Two entries can share everything that somebody sorts by, so something else decides in the end: for
 * a record its row number, which grows with each one that is saved, and for content the ID.
 */
const orderOf = Effect.fnUntraced(function* (
  collection: Collection,
  asked: OrderBy,
  { newest, withPrivate }: Pick<PageAsked, "newest" | "withPrivate">,
) {
  const chosen = asked.length ? asked : ([[newest, "desc"]] as const);
  for (const [name] of chosen) {
    const field = comparable(collection, name);
    if (!field || holdsMany(field))
      return yield* new Refusal({
        code: "invalid",
        message: `${collection.name} can't be sorted by ${name}.`,
        collection: collection.name,
        fields: [name],
      });
    if (!withPrivate && "private" in field && field.private)
      return yield* new Refusal({
        code: "invalid",
        message: `${collection.name}.${name} is private, and the order of a list and its nextCursor would tell what it is.`,
        fix: "Pass withPrivate: true if whoever gets this list may know it.",
        collection: collection.name,
        fields: [name],
      });
  }
  const order = chosen.map(([name, direction]): Order => ({
    value: valueOf(collection, name, "e"),
    direction,
  }));
  const last = isContent(collection.definition) ? "e.id" : "e.rowid";
  return [...order, { value: last, direction: order.at(-1)?.direction ?? "desc" }] as const;
});

/** One page. An entry that is added while somebody turns the pages never repeats or hides another. */
export const readPage = Effect.fnUntraced(function* ({
  collection,
  columns,
  wanted,
  orderBy,
  newest,
  limit,
  cursor,
  withPrivate,
  list,
}: PageAsked) {
  const { sql, batch } = yield* Database;
  const order = yield* orderOf(collection, orderBy, { newest, withPrivate });
  const query = yield* fingerprint([
    collection.name,
    ...list,
    // Without its values, because "still to come" is another time on each page.
    wanted.text,
    [...orderBy],
  ]);

  const whole: Part = { text: "1", values: [], order };
  const parts =
    cursor === null ? [whole] : partsAfter(order, yield* readCursor(cursor, query, order));
  const keys = order.map(({ value }, index) => `${value} AS key${index}`).join(", ");
  const found = yield* batch(
    parts.map((part) =>
      sql.unsafe<SavedRow>(
        `SELECT ${columns}, ${keys} FROM ${collection.source} e
          WHERE ${wanted.text} AND ${part.text}
          ORDER BY ${part.order.map(({ value, direction }) => `${value} ${direction}`).join(", ")}
          LIMIT ${limit + 1}`,
        [...wanted.values, ...part.values],
      ),
    ),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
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
  return { rows, nextCursor };
});
