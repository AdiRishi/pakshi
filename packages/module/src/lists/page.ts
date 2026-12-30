import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import { Database } from "../database/database.ts";
import { checkRows } from "../database/rows.ts";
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

export const pageSize = 50;
const mostAtOnce = 100;

/** For what somebody else asks for. Pakshi's own code may read more at once. */
export const checkLimit = Effect.fnUntraced(function* (limit = pageSize) {
  if (limit < 1 || limit > mostAtOnce)
    return yield* new Refusal({
      code: "invalid",
      message: `limit is ${limit}, and can be from 1 to ${mostAtOnce}.`,
      fix: "Use nextCursor for the rest, or all().",
    });
  return limit;
});

/** The most that `all()` reads at once. It goes on by itself, so nobody sees these pages. */
const mostOfAll = 250;

/** How much of a list the site's code wants. */
interface SiteAsked {
  readonly limit: number;
  readonly cursor: string | null;
  readonly page?: number;
  readonly total?: boolean;
  readonly isAll?: boolean;
}

/** Checks what the site's code asks of a list, for `readPage`. */
export const checkPage = Effect.fnUntraced(function* (asked: SiteAsked) {
  const { limit, cursor, page, total, isAll } = asked;
  if (isAll) return { limit: Math.min(limit, mostOfAll), cursor };
  if (page !== undefined && page < 1)
    return yield* new Refusal({
      code: "invalid",
      message: `page is ${page}, and the first page is 1.`,
    });
  if (page !== undefined && cursor !== null)
    return yield* new Refusal({
      code: "invalid",
      message: "A list takes a page or a cursor, not both.",
      fix: 'Use page for page numbers, and cursor for "Show more".',
    });
  return {
    limit: yield* checkLimit(limit),
    cursor,
    skip: ((page ?? 1) - 1) * limit,
    onlyCounts: total,
    isLenient: true,
  } satisfies HowMuch;
});

/** SQL with a `?` for each value. */
interface Condition {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** How much of a list to read, and from where. */
export interface HowMuch {
  readonly limit: number;
  readonly cursor: string | null;
  /** How many to leave out before the first one, for page numbers. */
  readonly skip?: number | undefined;
  /** Counts them all, and remembers which they were, for whoever chooses all of them. */
  readonly total?: boolean | undefined;
  /** Counts them all, and remembers nothing. */
  readonly onlyCounts?: boolean | undefined;
  /** A cursor that isn't one of this list starts from the top, such as one from an old address. */
  readonly isLenient?: boolean | undefined;
}

export interface PageAsked extends HowMuch {
  /** Common table expressions shared by the page and its count. */
  readonly with?: Condition;
  readonly columns: string | Condition;
  /** A list with a revision per row can compare snapshots without relying on the read time. */
  readonly selectionRevision?: string;
  /** The table, with a name for it if the rest uses one. */
  readonly from: string;
  readonly where: Condition;
  /** The last one tells any two rows apart, and is never empty. */
  readonly order: readonly Order[];
  /** Use one cursor condition when no index supports this order. */
  readonly scanOnce?: boolean;
  /** What makes this list another one than the next, so that a cursor can't change it. */
  readonly list: readonly Json[];
}

const checkCounted = checkRows(
  Schema.Struct({
    total: Schema.NullOr(Schema.Int),
    /** What tells them apart, if somebody can choose all of them at once. */
    keys: Schema.fromJsonString(Schema.Array(Schema.String)),
  }),
);
const readCell = Schema.decodeUnknownSync(
  Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
);

export const inOrder = (order: readonly Order[]) =>
  order.map(({ value, direction }) => `${value} ${direction}`).join(", ");

/**
 * One page. A row that is added while somebody turns the pages never repeats or hides another. Check
 * its rows with `checkRows`.
 */
export const readPage = ({
  with: tables,
  columns: selected,
  selectionRevision,
  from,
  where,
  order,
  scanOnce = false,
  limit,
  cursor,
  skip = 0,
  total = false,
  onlyCounts = false,
  isLenient = false,
  list,
}: PageAsked) =>
  Effect.gen(function* () {
    const { sql, batch } = yield* Database;
    const { text: columns, values: columnValues } =
      typeof selected === "string" ? { text: selected, values: [] } : selected;
    const prefix = tables ? `WITH ${tables.text} ` : "";
    const bindings = tables?.values ?? [];
    const bound = tables ? [...bindings, ...columnValues] : columnValues;
    const query = yield* fingerprint(list);
    const whole: Part = { text: "1", values: [], order };
    const after =
      cursor === null
        ? undefined
        : yield* readCursor(cursor, query, order).pipe(
            Effect.catchIf(
              () => isLenient,
              () => Effect.undefined,
            ),
          );
    const parts = after
      ? partsAfter(order, after, {
          scanOnce,
          filterBindings: bound.length + where.values.length,
        })
      : [whole];
    const keys = order.map(({ value }, index) => `${value} AS key${index}`).join(", ");
    const reading = parts.map((part) => {
      const wanted = `${where.text} AND ${part.text}`;
      const values = [...where.values, ...part.values];
      const ordered = `ORDER BY ${inOrder(part.order)}`;
      const some = `LIMIT ${limit + 1} OFFSET ${skip}`;
      const select = `${prefix}SELECT ${columns}, ${keys} FROM ${from} WHERE ${wanted}`;
      if (!skip) return sql.unsafe<object>(`${select} ${ordered} ${some}`, [...bound, ...values]);
      // Anybody can ask for page 1,000,000, and SQLite would read each whole row before it.
      const last = order.at(-1)?.value ?? "NULL";
      return sql.unsafe<object>(
        `${select} AND ${last} IN (SELECT ${last} FROM ${from} WHERE ${wanted} ${ordered} ${some})
          ${ordered}`,
        [...bound, ...values, ...values],
      );
    });
    const identity = rowKey(order);
    const key = selectionRevision ? `json_array(${identity}, ${selectionRevision})` : identity;
    const counted = total
      ? // Few enough to choose are counted by their keys, and only a longer list is read once more.
        `WITH ${tables ? `${tables.text}, ` : ""}some AS MATERIALIZED (
            SELECT ${key} AS key FROM ${from} WHERE ${where.text} LIMIT ${mostChosen + 1})
          SELECT iif(count(*) > ${mostChosen}, (SELECT count(*) FROM ${from} WHERE ${where.text}),
            count(*)) AS total, json_group_array(key) AS keys FROM some`
      : onlyCounts
        ? `${prefix}SELECT count(*) AS total, '[]' AS keys FROM ${from} WHERE ${where.text}`
        : "SELECT NULL AS total, '[]' AS keys";
    const counting = sql.unsafe<object>(counted, [
      ...(total || onlyCounts ? [...bindings, ...where.values] : []),
      ...(total ? where.values : []),
    ]);
    // Together, so that the number and the rows are of the same moment.
    const [counts, ...found] = yield* batch([counting, ...reading]).pipe(
      Effect.catchTag("RuleBroken", Effect.die),
    );
    const [all] = yield* checkCounted(counts);
    const read = found.flat();
    const rows = read.slice(0, limit);
    const last = rows.at(-1);
    const cells = new Map(Object.entries(last ?? {}));
    const nextCursor =
      last && read.length > limit
        ? yield* writeCursor(
            query,
            order.map((_, index) => readCell(cells.get(`key${index}`))),
          )
        : null;
    const page = { rows, nextCursor, total: all?.total ?? null };
    if (!total || !all) return { ...page, seen: null };
    if (selectionRevision) {
      // A prefix of a large list cannot stand for every match.
      const seen = all.total === all.keys.length ? yield* digestOf(all.keys) : null;
      return { ...page, seen };
    }
    const readAt = yield* Clock.currentTimeMillis;
    const digest = yield* digestOf(all.keys);
    return { ...page, seen: writeSeen({ readAt, digest }) };
  });

/** The rows after a numeric position and its tie-breaking ID. A bad cursor starts at the top. */
export function afterPosition(
  sql: SqlClient,
  cursor: string | null,
  columns: Statement<object>,
  direction: "asc" | "desc",
) {
  const [at, last] = cursor?.split(" ") ?? [];
  if (!last || !Number.isFinite(Number(at))) return sql`1`;
  const compare = sql.literal(direction === "asc" ? ">" : "<");
  return sql`${columns} ${compare} (${Number(at)}, ${last})`;
}

/** Cuts a page out of one row more than it has. */
export const takePage = <Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => readonly [number | null, string],
  size = pageSize,
) => {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > size && last ? keyOf(last).join(" ") : null };
};
