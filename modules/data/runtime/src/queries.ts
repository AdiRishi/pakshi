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
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { toRecord, type Row } from "./records.js";
import type { CollectionTable, FieldLinks, Tables } from "./tables.js";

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
}

/** Whether a row can lack a value. Every record has the columns that are not its own fields. */
function isNullable({ field, fallback }: PlainColumn) {
  return field !== moment && field !== identifier && (!field.required || fallback !== undefined);
}

function plainColumn({ table, columns }: CollectionTable, name: string): PlainColumn | undefined {
  if (name === "id") return { column: table.id, field: identifier };
  if (name === "createdAt") return { column: table.createdAt, field: moment };
  if (name === "updatedAt") return { column: table.updatedAt, field: moment };
  const stored = columns.get(name);
  return stored && isScalar(stored.field) ? stored : undefined;
}

/** The characters JavaScript trims, so that blank text means the same here as in a write. */
const blanks = " \t\n\v\f\r\u00a0\ufeff";

/** Matches what a required field refuses. */
function isEmpty({ column, field, fallback }: PlainColumn) {
  if (fallback !== undefined) return sql`0`;
  switch (field.type) {
    case "text":
      return sql`trim(coalesce(${column}, ''), ${blanks}) = ''`;
    case "list":
    case "blocks":
      return sql`coalesce(${column}, '[]') = '[]'`;
    default:
      return isNull(column);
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
    const matches = (against: SQLWrapper) => {
      if (value === null) return isNull(against);
      const bind = (item: Scalar) => sql.param(item, column);
      if (!isComparison(value)) return eq(against, bind(value));
      return and(
        ...bounds.flatMap((bound) => {
          const limit = value[bound];
          return limit === undefined ? [] : [comparisons[bound](against, bind(limit))];
        }),
        value.in && sql`${against} IN ${valuesOf(value.in)}`,
        // D1 limits a LIKE pattern to 50 bytes.
        value.contains === undefined
          ? undefined
          : sql`instr(lower(${against}), lower(${value.contains})) > 0`,
      );
    };

    if (fallback !== undefined) {
      const preset = sql`${sql.param(fallback, column)}`;
      conditions.push(
        value === null
          ? sql`0`
          : sql`(${matches(column)} OR (${isNull(column)} AND ${matches(preset)}))`,
      );
    } else if (!links) conditions.push(matches(column));
    else if (value === null) conditions.push(sql`NOT ${exists(linkedTo(db, target, links))}`);
    else conditions.push(exists(linkedTo(db, target, links, matches(column))));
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
  order.push({ column: target.table.id, field: identifier, name: "id", direction: "desc" });
  return order;
});

/**
 * SQLite reads every earlier row again unless one simple comparison says where to start.
 * There is none for a descending field that can be missing, because those come last.
 */
function startingAt(first: Order | undefined, key: Value | undefined) {
  if (!first || key == null) return undefined;
  if (first.direction === "asc") return gte(first.column, key);
  return isNullable(first) ? undefined : lte(first.column, key);
}

/** SQLite puts missing values first in ascending order and last in descending order. */
function after(order: readonly Order[], keys: readonly Value[]) {
  let rest: SQL | undefined;
  for (const [index, entry] of [...order.entries()].reverse()) {
    const { column, direction } = entry;
    const key = keys[index] ?? null;
    const same = key === null ? isNull(column) : eq(column, key);
    const beyond =
      direction === "asc"
        ? key === null
          ? isNotNull(column)
          : gt(column, key)
        : key === null
          ? undefined
          : or(lt(column, key), isNullable(entry) ? isNull(column) : undefined);
    rest = or(beyond, rest ? and(same, rest) : undefined) ?? sql`0`;
  }
  return and(startingAt(order[0], keys[0]), rest);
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
  let position: SQL | undefined;
  if (cursor !== undefined) {
    const page = yield* Schema.decodeEffect(Cursor)(cursor).pipe(
      Effect.filterOrFail((page) => page.query === query && page.keys.length === order.length),
      Effect.mapError(() => invalid("The cursor belongs to a different query.")),
    );
    position = after(order, page.keys);
  }
  const rows: readonly Row[] = yield* database.run(
    database.db
      .select()
      .from(target.table)
      .where(and(matches, position))
      .orderBy(...order.map(({ column, direction }) => (direction === "asc" ? asc : desc)(column)))
      .limit(limit + 1),
  );
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const items = yield* complete(database, tables, target, shown, { include, published });
  if (!last || rows.length <= limit) return { items, nextCursor: null };
  const keys = order.map(({ name }) => last[name] ?? null);
  return { items, nextCursor: yield* Schema.encodeEffect(Cursor)({ query, keys }) };
});
