import { InvalidInput, type Database } from "@pakshi/runtime";
import { isScalar, isScalarValue, type Field, type Value } from "@repo/fields";
import type { Comparison, Filters, OrderBy, Scalar } from "@repo/fields/site";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  notExists,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import type { RunnableQuery } from "drizzle-orm/runnable-query";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { orDefault, type CollectionTable, type FieldLinks, type PlainColumn } from "./tables.js";

const identifier = { type: "text" } as const satisfies Field;
const comparisons = { gt, gte, lt, lte } as const;
const bounds = ["gt", "gte", "lt", "lte"] as const;

export function invalid(message: string) {
  return new InvalidInput({ message });
}

/** D1 accepts 100 bound values in a statement, so a list of values travels as one. */
export function valuesOf(values: readonly Value[]) {
  return sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;
}

/** What a query reads. `system` holds the columns that are not fields, by their public name. */
export interface Queryable {
  readonly target: Pick<CollectionTable, "collection" | "columns" | "links" | "rowId">;
  readonly system: Readonly<Record<string, PlainColumn>> & { readonly id: PlainColumn };
  /** Whether a reference to this ID leads anywhere for the reader. Without it, each one does. */
  readonly leads?: (collection: string, id: SQLWrapper) => SQL;
}

interface QueryColumn extends PlainColumn {
  /** Whether a row can lack a value. */
  readonly optional?: boolean;
}

function plainColumn({ target, system }: Queryable, name: string): QueryColumn | undefined {
  if (Object.hasOwn(system, name)) return system[name];
  const stored = target.columns.get(name);
  return stored && isScalar(stored.field)
    ? { ...stored, optional: !stored.field.required }
    : undefined;
}

/** The characters JavaScript trims, so that blank text means the same here as in a write. */
const blanks = " \t\n\v\f\r\u00a0\ufeff";

/** Matches what a required field refuses. */
function isEmpty({ column, field, fallback }: PlainColumn) {
  const value = orDefault(column, fallback);
  switch (field.type) {
    case "text":
      return sql`trim(coalesce(${value}, ''), ${blanks}) = ''`;
    case "list":
    case "blocks":
      return sql`coalesce(${value}, '[]') = '[]'`;
    default:
      return isNull(value);
  }
}

function isComparison(value: Filters[string]): value is Comparison {
  return Predicate.isObject(value);
}

function linkedTo(
  db: Database["Service"]["db"],
  { rowId }: Pick<CollectionTable, "rowId">,
  links: FieldLinks["table"],
  matches?: SQL,
) {
  return db
    .select({ found: sql`1` })
    .from(links)
    .where(and(eq(links.record, rowId), matches));
}

export const filterBy = Effect.fnUntraced(function* (
  { db }: Database["Service"],
  source: Queryable,
  filters: Filters = {},
) {
  const { target } = source;
  // Given a list of IDs, SQLite can still prefer an index on another field and read every row with
  // that value. The plus keeps the other fields off their indexes.
  const { id = null } = filters;
  const byId = isComparison(id) && id.in !== undefined;
  const conditions: (SQL | undefined)[] = [];
  for (const [name, value] of Object.entries(filters)) {
    const path = `${target.collection}.${name}`;
    const stored = target.columns.get(name);
    const linked = target.links.get(name);
    const links = linked?.table;
    const reference = linked?.field ?? stored?.field;
    const leads = (id: SQLWrapper) =>
      reference?.type === "reference" ? source.leads?.(reference.collection, id) : undefined;
    if (links && (value === null || (isComparison(value) && value.empty))) {
      conditions.push(notExists(linkedTo(db, target, links, leads(links.target))));
      continue;
    }
    const seen = stored && leads(stored.column);
    const orUnseen = (empty: SQL) => (seen ? or(empty, not(seen)) : empty);
    if (isComparison(value) && value.empty) {
      if (!stored) return yield* invalid(`Cannot filter by ${path}.`);
      conditions.push(orUnseen(isEmpty(stored)));
      continue;
    }
    const { column, field, fallback }: PlainColumn = links
      ? { column: links.target, field: identifier }
      : (plainColumn(source, name) ?? (yield* invalid(`Cannot filter by ${path}.`)));
    const given = isComparison(value)
      ? [...bounds.flatMap((bound) => value[bound] ?? []), ...(value.in ?? [])]
      : value === null
        ? []
        : [value];
    if (!given.every((item) => isScalarValue(field, item)))
      return yield* invalid(`The filter for ${path} has the wrong type of value.`);

    if (isComparison(value) && value.contains !== undefined && (field.type !== "text" || links))
      return yield* invalid(`Only a text field can contain text. Check the filter for ${path}.`);
    const plain = orDefault(column, fallback);
    const current = byId && name !== "id" ? sql`+${plain}` : plain;
    const bind = (item: Scalar) => sql.param(item, column);
    const matches = () => {
      if (value === null) return orUnseen(isNull(current));
      if (!isComparison(value)) return and(eq(current, bind(value)), leads(bind(value)));
      return and(
        ...bounds.flatMap((bound) => {
          const limit = value[bound];
          return limit === undefined ? [] : [comparisons[bound](current, bind(limit))];
        }),
        value.in && sql`${current} IN ${valuesOf(value.in)}`,
        // D1 limits a LIKE pattern to 50 bytes.
        value.contains === undefined
          ? undefined
          : sql`instr(lower(${current}), lower(${value.contains})) > 0`,
        leads(column),
      );
    };
    conditions.push(links ? exists(linkedTo(db, target, links, matches())) : matches());
  }
  return and(...conditions);
});

export interface Order extends Omit<QueryColumn, "field"> {
  readonly name: string;
  readonly direction: "asc" | "desc";
}

/**
 * Sorts by the requested fields, or else by `usual`. Two records can share every requested
 * value, and a page boundary must fall between them, so the last column identifies the record.
 * It runs the same way as the field before it, so one index serves both directions.
 */
export const ordering = Effect.fnUntraced(function* (
  source: Queryable,
  orderBy: OrderBy = {},
  usual: OrderBy = {},
) {
  const requested = Object.entries(orderBy);
  const order: Order[] = [];
  for (const [name, direction] of requested.length ? requested : Object.entries(usual)) {
    const plain = plainColumn(source, name);
    if (!plain) return yield* invalid(`Cannot sort by ${source.target.collection}.${name}.`);
    order.push({ ...plain, name, direction });
  }
  const { direction } = order.at(-1) ?? { direction: "desc" };
  order.push({ ...source.system.id, name: "id", direction });
  return order;
});

interface Part {
  readonly where: SQL | undefined;
  /** Only what can still differ, because SQLite would sort by a value that all rows share. */
  readonly order: readonly Order[];
}

/**
 * What comes after the last row of a page, nearest first. SQLite would read every earlier row
 * again to answer this as one condition, but it can start each of these parts in the right place.
 * Missing values come first in ascending order and last in descending order.
 */
function partsAfter(order: readonly Order[], keys: readonly Value[]) {
  const parts: Part[] = [];
  const equal = order.map(({ column, fallback }, index) => {
    const stored = orDefault(column, fallback);
    return keys[index] == null ? isNull(stored) : eq(stored, sql.param(keys[index], column));
  });
  for (const [index, { column, fallback, direction, optional }] of [...order.entries()].reverse()) {
    const stored = orDefault(column, fallback);
    const key = sql.param(keys[index], column);
    const missing = keys[index] == null;
    const add = (condition: SQL, from: number) =>
      parts.push({ where: and(...equal.slice(0, index), condition), order: order.slice(from) });
    if (direction === "asc") add(missing ? isNotNull(stored) : gt(stored, key), index);
    else if (!missing) {
      add(lt(stored, key), index);
      if (optional) add(isNull(stored), index + 1);
    }
  }
  return parts;
}

const Cursor = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(
    Schema.fromJsonString(
      Schema.Struct({
        query: Schema.String,
        keys: Schema.Array(Schema.Json),
      }),
    ),
  ),
);

/** Ties a cursor to its query, so it cannot continue a different one. */
function fingerprint(query: readonly Schema.Json[]) {
  return Effect.promise(async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(query));
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex().slice(0, 16);
  });
}

/** Filters in one order, so that two ways of writing the same query share a cursor. */
export function sorted(filters: Filters = {}) {
  return Object.entries(filters).sort(([a], [b]) => (a < b ? -1 : 1));
}

interface PageOptions {
  readonly order: readonly Order[];
  /** Everything that selects rows, so a cursor cannot continue another query. */
  readonly query: readonly Schema.Json[];
  readonly cursor: string | undefined;
  readonly limit: number;
}

/** One of the queries that make up a page. */
interface PageQuery {
  readonly where: SQL | undefined;
  readonly orderBy: readonly SQL[];
  readonly limit: number;
}

/**
 * Reads one page. `select` adds the condition, order and limit it is given to its own query.
 * `keysOf` names a row's values as the order does, if its columns have other names.
 */
export const readPage = Effect.fnUntraced(function* <Row extends Readonly<Record<string, Value>>>(
  { batch }: Pick<Database["Service"], "batch">,
  { order, query, cursor, limit }: PageOptions,
  select: (part: PageQuery) => RunnableQuery<Row[], "sqlite">,
  keysOf: (row: Row) => Readonly<Record<string, Value>> = (row) => row,
) {
  const print = yield* fingerprint(query);
  let parts: readonly Part[] = [{ where: undefined, order }];
  if (cursor !== undefined) {
    const page = yield* Schema.decodeEffect(Cursor)(cursor).pipe(
      Effect.filterOrFail((page) => page.query === print && page.keys.length === order.length),
      Effect.mapError(() => invalid("The cursor belongs to a different query.")),
    );
    parts = partsAfter(order, page.keys);
  }
  const [first, ...others] = parts.map((part) =>
    select({
      where: part.where,
      orderBy: part.order.map(({ column, fallback, direction }) =>
        (direction === "asc" ? asc : desc)(orDefault(column, fallback)),
      ),
      limit: limit + 1,
    }),
  );
  const found = first ? (yield* batch([first, ...others])).flat() : [];
  const rows = found.slice(0, limit);
  const last = rows.at(-1);
  if (!last || found.length <= limit) return { rows, nextCursor: null };
  const values = keysOf(last);
  const keys = order.map(({ name, fallback }) => values[name] ?? fallback ?? null);
  return { rows, nextCursor: yield* Schema.encodeEffect(Cursor)({ query: print, keys }) };
});

/** Reads the IDs behind each reference to many records, in the order they were given. */
export const readLinks = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  { links }: Pick<CollectionTable, "links">,
  rows: readonly string[],
) {
  const linked = new Map(rows.map((id) => [id, new Map<string, readonly string[]>()]));
  for (const [name, { table }] of rows.length ? links : []) {
    const found = yield* run(
      db
        .select()
        .from(table)
        .where(sql`${table.record} IN ${valuesOf(rows)}`)
        .orderBy(table.record, table.position),
    );
    for (const [record, entries] of Map.groupBy(found, (link) => link.record))
      linked.get(record)?.set(
        name,
        entries.map((link) => link.target),
      );
  }
  return linked;
});
