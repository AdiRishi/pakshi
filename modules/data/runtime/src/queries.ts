import { InvalidInput, type Database } from "@pakshi/runtime";
import type { PublishedEntries } from "@repo/content-contract";
import type {
  Comparison,
  CountInput,
  Filters,
  ListInput,
  Scalar,
  StoredRecord,
} from "@repo/data-contract";
import { isScalar, isScalarValue, type Field, type Value, type Values } from "@repo/fields";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  sql,
  type SQL,
} from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { toRecord, type Row } from "./records.js";
import { orDefault, type CollectionTable, type FieldLinks, type Tables } from "./tables.js";

const moment = { type: "datetime" } as const satisfies Field;
const identifier = { type: "text" } as const satisfies Field;
const comparisons = { gt, gte, lt, lte } as const;
const bounds = ["gt", "gte", "lt", "lte"] as const;

function invalid(message: string) {
  return new InvalidInput({ message });
}

/** D1 accepts 100 bound values in a statement, so a list of values travels as one. */
export function valuesOf(values: readonly Value[]) {
  return sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;
}

interface PlainColumn {
  readonly column: SQLiteColumn;
  readonly field: Field;
  readonly fallback?: Scalar | undefined;
  /** Whether a record can lack a value. */
  readonly optional?: boolean;
}

function plainColumn({ table, columns }: CollectionTable, name: string): PlainColumn | undefined {
  if (name === "id") return { column: table.id, field: identifier };
  if (name === "createdAt") return { column: table.createdAt, field: moment };
  if (name === "updatedAt") return { column: table.updatedAt, field: moment };
  const stored = columns.get(name);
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
  { table }: CollectionTable,
  links: FieldLinks["table"],
  matches?: SQL,
) {
  return db
    .select({ found: sql`1` })
    .from(links)
    .where(and(eq(links.record, table.id), matches));
}

export const filterBy = Effect.fnUntraced(function* (
  { db }: Database["Service"],
  target: CollectionTable,
  filters: Filters = {},
) {
  const conditions: (SQL | undefined)[] = [];
  for (const [name, value] of Object.entries(filters)) {
    const path = `${target.collection}.${name}`;
    const links = target.links.get(name)?.table;
    if (isComparison(value) && value.empty) {
      const stored = target.columns.get(name);
      if (stored) conditions.push(isEmpty(stored));
      else if (links) conditions.push(sql`NOT ${exists(linkedTo(db, target, links))}`);
      else return yield* invalid(`Cannot filter by ${path}.`);
      continue;
    }
    const { column, field, fallback }: PlainColumn = links
      ? { column: links.target, field: identifier }
      : (plainColumn(target, name) ?? (yield* invalid(`Cannot filter by ${path}.`)));
    const given = isComparison(value)
      ? [...bounds.flatMap((bound) => value[bound] ?? []), ...(value.in ?? [])]
      : value === null
        ? []
        : [value];
    if (!given.every((item) => isScalarValue(field, item)))
      return yield* invalid(`The filter for ${path} has the wrong type of value.`);

    if (isComparison(value) && value.contains !== undefined && (field.type !== "text" || links))
      return yield* invalid(`Only a text field can contain text. Check the filter for ${path}.`);
    const stored = orDefault(column, fallback);
    const bind = (item: Scalar) => sql.param(item, column);
    const matches = () => {
      if (value === null) return isNull(stored);
      if (!isComparison(value)) return eq(stored, bind(value));
      return and(
        ...bounds.flatMap((bound) => {
          const limit = value[bound];
          return limit === undefined ? [] : [comparisons[bound](stored, bind(limit))];
        }),
        value.in && sql`${stored} IN ${valuesOf(value.in)}`,
        // D1 limits a LIKE pattern to 50 bytes.
        value.contains === undefined
          ? undefined
          : sql`instr(lower(${stored}), lower(${value.contains})) > 0`,
      );
    };

    if (!links) conditions.push(matches());
    else if (value === null) conditions.push(sql`NOT ${exists(linkedTo(db, target, links))}`);
    else conditions.push(exists(linkedTo(db, target, links, matches())));
  }
  return and(...conditions);
});

export const findTable = Effect.fnUntraced(function* (tables: Tables, collection: string) {
  return tables.get(collection) ?? (yield* invalid(`Unknown collection "${collection}".`));
});

export function idsIn(value: Value | undefined): readonly string[] {
  if (Predicate.isString(value)) return [value];
  return Array.isArray(value) ? value.filter(Predicate.isString) : [];
}

/** Adds the IDs behind each reference to many records. */
export const toRecords = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  target: CollectionTable,
  rows: readonly Row[],
) {
  const linked = new Map(rows.map(({ id }) => [id, new Map<string, readonly string[]>()]));
  const ids = valuesOf([...linked.keys()]);
  for (const [name, { table }] of rows.length ? target.links : []) {
    const found = yield* run(
      db
        .select()
        .from(table)
        .where(sql`${table.record} IN ${ids}`)
        .orderBy(table.record, table.position),
    );
    for (const [record, links] of Map.groupBy(found, (link) => link.record))
      linked.get(record)?.set(
        name,
        links.map((link) => link.target),
      );
  }
  return rows.map((row) => toRecord(target, row, linked.get(row.id) ?? new Map()));
});

/** Where a reference to a published entry leads, when the site has the Content module. */
export type Published = Option.Option<PublishedEntries["Service"]>;

interface Including {
  readonly include?: readonly string[] | undefined;
  readonly published: Published;
}

/** Reads what a reference points at. Content leaves out entries a visitor could not see. */
const findReferenced = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  published: Published,
  collection: string,
  ids: readonly string[],
): Effect.fn.Return<readonly (Values & { readonly id: string })[], Error> {
  const other = tables.get(collection);
  if (!ids.length) return [];
  if (!other) return Option.isSome(published) ? yield* published.value.get(collection, ids) : [];
  const found: readonly Row[] = yield* database.run(
    database.db
      .select()
      .from(other.table)
      .where(sql`${other.table.id} IN ${valuesOf(ids)}`),
  );
  return yield* toRecords(database, other, found);
});

/** Turns rows into records, with whatever the query includes. */
export const complete = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  target: CollectionTable,
  rows: readonly Row[],
  { include = [], published }: Including,
) {
  const records = yield* toRecords(database, target, rows);
  for (const name of include) {
    const field = Object.hasOwn(target.fields, name) ? target.fields[name] : undefined;
    if (field?.type !== "reference")
      return yield* invalid(`Cannot include ${target.collection}.${name}.`);
    const referenced = (record: StoredRecord) => idsIn(record[name + (field.many ? "Ids" : "Id")]);
    const wanted = [...new Set(records.flatMap(referenced))];
    const found = yield* findReferenced(database, tables, published, field.collection, wanted);
    const expanded = new Map(found.map((item) => [item.id, item]));
    for (const [index, record] of records.entries()) {
      const items = referenced(record).flatMap((id) => expanded.get(id) ?? []);
      records[index] = { ...record, [name]: field.many ? items : (items[0] ?? null) };
    }
  }
  return records;
});

interface Order extends PlainColumn {
  readonly name: string;
  readonly direction: "asc" | "desc";
}

const ordering = Effect.fnUntraced(function* (
  target: CollectionTable,
  orderBy: ListInput["orderBy"] = {},
) {
  const order: Order[] = [];
  for (const [name, direction] of Object.entries(orderBy)) {
    const plain = plainColumn(target, name);
    if (!plain) return yield* invalid(`Cannot sort by ${target.collection}.${name}.`);
    order.push({ ...plain, name, direction });
  }
  if (!order.length)
    order.push({
      column: target.table.createdAt,
      field: moment,
      name: "createdAt",
      direction: "desc",
    });
  // Two records can share every requested value, and a page boundary must fall between them.
  // The ID runs the same way as the last field, so one index serves both directions.
  const { direction } = order.at(-1) ?? { direction: "desc" };
  order.push({ column: target.table.id, field: identifier, name: "id", direction });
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
function fingerprint({ collection, where = {}, orderBy = {} }: ListInput) {
  return Effect.promise(async () => {
    const query = JSON.stringify([
      collection,
      Object.entries(where).sort(([a], [b]) => (a < b ? -1 : 1)),
      Object.entries(orderBy),
    ]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(query));
    return new Uint8Array(digest).toHex().slice(0, 16);
  });
}

export const countRecords = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  input: CountInput,
) {
  const target = yield* findTable(tables, input.collection);
  const matches = yield* filterBy(database, target, input.where);
  const [row] = yield* database.run(
    database.db.select({ total: count() }).from(target.table).where(matches),
  );
  return row?.total ?? 0;
});

export const listRecords = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  input: ListInput,
  published: Published,
) {
  const { limit = 25, cursor, include } = input;
  const target = yield* findTable(tables, input.collection);
  const matches = yield* filterBy(database, target, input.where);
  const order = yield* ordering(target, input.orderBy);
  const query = yield* fingerprint(input);
  let parts: readonly Part[] = [{ where: undefined, order }];
  if (cursor !== undefined) {
    const page = yield* Schema.decodeEffect(Cursor)(cursor).pipe(
      Effect.filterOrFail((page) => page.query === query && page.keys.length === order.length),
      Effect.mapError(() => invalid("The cursor belongs to a different query.")),
    );
    parts = partsAfter(order, page.keys);
  }
  const [first, ...others] = parts.map((part) =>
    database.db
      .select()
      .from(target.table)
      .where(and(matches, part.where))
      .orderBy(
        ...part.order.map(({ column, fallback, direction }) =>
          (direction === "asc" ? asc : desc)(orDefault(column, fallback)),
        ),
      )
      .limit(limit + 1),
  );
  const found = first ? yield* database.batch([first, ...others]) : [];
  const rows: readonly Row[] = found.flat();
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const items = yield* complete(database, tables, target, shown, { include, published });
  if (!last || rows.length <= limit) return { items, nextCursor: null };
  const keys = order.map(({ name, fallback }) => last[name] ?? fallback ?? null);
  return { items, nextCursor: yield* Schema.encodeEffect(Cursor)({ query, keys }) };
});
