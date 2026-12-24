import type { Database } from "@pakshi/runtime";
import {
  filterBy,
  invalid,
  ordering,
  readLinks,
  readPage,
  sorted,
  valuesOf,
} from "@repo/collections";
import type { PublishedEntries } from "@repo/content-contract";
import type { CountInput, ListInput, StoredRecord } from "@repo/data-contract";
import type { Value, Values } from "@repo/fields";
import { and, count, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { toRecord, type Row } from "./records.js";
import { queryable, type CollectionTable, type Tables } from "./tables.js";

export const findTable = Effect.fnUntraced(function* (tables: Tables, collection: string) {
  return tables.get(collection) ?? (yield* invalid(`Unknown collection "${collection}".`));
});

export function idsIn(value: Value | undefined): readonly string[] {
  if (Predicate.isString(value)) return [value];
  return Array.isArray(value) ? value.filter(Predicate.isString) : [];
}

/** Adds the IDs behind each reference to many records. */
export const toRecords = Effect.fnUntraced(function* (
  database: Database["Service"],
  target: CollectionTable,
  rows: readonly Row[],
) {
  const linked = yield* readLinks(
    database,
    target,
    rows.map(({ id }) => id),
  );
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

export const countRecords = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  input: CountInput,
) {
  const target = yield* findTable(tables, input.collection);
  const matches = yield* filterBy(database, queryable(target), input.where);
  const [row] = yield* database.run(
    database.db.select({ total: count() }).from(target.table).where(matches),
  );
  return row?.total ?? 0;
});

export const listRecords = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  { collection, where, orderBy = {}, limit = 25, cursor, include }: ListInput,
  published: Published,
) {
  const target = yield* findTable(tables, collection);
  const source = queryable(target);
  const matches = yield* filterBy(database, source, where);
  const order = yield* ordering(source, orderBy, { createdAt: "desc" });
  const query = [collection, sorted(where), Object.entries(orderBy)];
  const { table } = target;
  const { rows, nextCursor } = yield* readPage(database, { order, query, cursor, limit }, (part) =>
    database.db
      .select()
      .from(table)
      .where(and(matches, part.where))
      .orderBy(...part.orderBy)
      .limit(part.limit),
  );
  const items = yield* complete(database, tables, target, rows, { include, published });
  return { items, nextCursor };
});
