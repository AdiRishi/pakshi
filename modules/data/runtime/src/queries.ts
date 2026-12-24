import { InvalidInput, type Database } from "@pakshi/runtime";
import type { Comparison, CountInput, Filters, ListInput, StoredRecord } from "@repo/data-contract";
import { isScalar, isScalarValue, type Field, type Value } from "@repo/fields";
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
} from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { toRecord, type Row } from "./records.js";
import type { CollectionTable, Tables } from "./tables.js";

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
}

function plainColumn({ table, columns }: CollectionTable, name: string): PlainColumn | undefined {
  if (name === "id") return { column: table.id, field: identifier };
  if (name === "createdAt") return { column: table.createdAt, field: moment };
  if (name === "updatedAt") return { column: table.updatedAt, field: moment };
  const stored = columns.get(name);
  return stored && isScalar(stored.field) ? stored : undefined;
}

function isComparison(value: Filters[string]): value is Comparison {
  return Predicate.isObject(value);
}

export const filterBy = Effect.fnUntraced(function* (
  { db }: Database["Service"],
  target: CollectionTable,
  filters: Filters = {},
) {
  const conditions: SQL[] = [];
  for (const [name, value] of Object.entries(filters)) {
    const path = `${target.collection}.${name}`;
    const links = target.links.get(name)?.table;
    const { column, field } = links
      ? { column: links.target, field: identifier }
      : (plainColumn(target, name) ?? (yield* invalid(`Cannot filter by ${path}.`)));
    const given = isComparison(value)
      ? [...bounds.flatMap((bound) => value[bound] ?? []), ...(value.in ?? [])]
      : value === null
        ? []
        : [value];
    if (!given.every((item) => isScalarValue(field, item)))
      return yield* invalid(`The filter for ${path} has the wrong type of value.`);

    const matches: SQL[] = [];
    if (isComparison(value)) {
      for (const bound of bounds) {
        const limit = value[bound];
        if (limit !== undefined) matches.push(comparisons[bound](column, limit));
      }
      if (value.in) matches.push(sql`${column} IN ${valuesOf(value.in)}`);
    } else matches.push(value === null ? isNull(column) : eq(column, value));

    if (!links) conditions.push(...matches);
    else {
      const linked = db
        .select({ found: sql`1` })
        .from(links)
        .where(
          and(eq(links.record, target.table.id), value === null ? undefined : and(...matches)),
        );
      conditions.push(value === null ? sql`NOT ${exists(linked)}` : exists(linked));
    }
  }
  return and(...conditions);
});

export const findTable = Effect.fnUntraced(function* (tables: Tables, collection: string) {
  return tables.get(collection) ?? (yield* invalid(`Unknown collection "${collection}".`));
});

const toRecords = Effect.fnUntraced(function* (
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

/** Adds the IDs behind each reference to many records, then any records to include. */
export const complete = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  target: CollectionTable,
  rows: readonly Row[],
  include: readonly string[] = [],
) {
  const { db, run } = database;
  const records = yield* toRecords(database, target, rows);
  for (const name of include) {
    const field = Object.hasOwn(target.fields, name) ? target.fields[name] : undefined;
    const other = field?.type === "reference" ? tables.get(field.collection) : undefined;
    if (!field || field.type !== "reference" || !other)
      return yield* invalid(`Cannot include ${target.collection}.${name}.`);
    const referenced = (record: StoredRecord) => record[name + (field.many ? "Ids" : "Id")];
    const wanted = [...new Set(records.flatMap((record) => referenced(record) ?? []))];
    const found: readonly Row[] = wanted.length
      ? yield* run(
          db
            .select()
            .from(other.table)
            .where(sql`${other.table.id} IN ${valuesOf(wanted)}`),
        )
      : [];
    const expanded = new Map(
      (yield* toRecords(database, other, found)).map((record) => [record.id, record]),
    );
    for (const [index, record] of records.entries()) {
      const value = referenced(record);
      const expand = (id: Value) => (Predicate.isString(id) && expanded.get(id)) || null;
      records[index] = {
        ...record,
        [name]: Array.isArray(value) ? value.map(expand) : expand(value ?? null),
      };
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

/** SQLite puts missing values first in ascending order and last in descending order. */
function after(order: readonly Order[], keys: readonly Value[]) {
  let rest: SQL | undefined;
  for (const [index, { column, direction }] of [...order.entries()].reverse()) {
    const key = keys[index] ?? null;
    const same = key === null ? isNull(column) : eq(column, key);
    const beyond =
      direction === "asc"
        ? key === null
          ? isNotNull(column)
          : gt(column, key)
        : key === null
          ? undefined
          : or(lt(column, key), isNull(column));
    rest = or(beyond, rest ? and(same, rest) : undefined) ?? sql`0`;
  }
  return rest;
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
  const items = yield* complete(database, tables, target, shown, include);
  if (!last || rows.length <= limit) return { items, nextCursor: null };
  const keys = order.map(({ name }) => last[name] ?? null);
  return { items, nextCursor: yield* Schema.encodeEffect(Cursor)({ query, keys }) };
});
