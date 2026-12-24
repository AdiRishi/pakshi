import type { Media } from "@pakshi/media-service";
import type { Database, DatabaseError, Statement } from "@pakshi/runtime";
import { filterBy, indexRules, insertIf, insertLinks } from "@repo/collections";
import type { CommitResult, Operation } from "@repo/data-contract";
import {
  limitsOf,
  mediaReferences,
  validateValues,
  withDefaults,
  type Fields,
  type Values,
} from "@repo/fields";
import { and, eq, exists, gt, lt, not, notExists, sql, type SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { findTable, idsIn, toRecords, type Published } from "./queries.js";
import type { Row } from "./records.js";
import { layout, queryable, refusals, type CollectionTable, type Tables } from "./tables.js";

type Update = Extract<Operation, { type: "update" }>;

function updateProblems(fields: Fields, { changes = {}, by = {} }: Update) {
  const errors: Record<string, string> = {};
  for (const [name, value] of Object.entries(changes)) {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    Object.assign(
      errors,
      field ? validateValues({ [name]: field }, { [name]: value }, true) : { [name]: "invalid" },
    );
  }
  for (const [name, amount] of Object.entries(by)) {
    const type = Object.hasOwn(fields, name) ? fields[name]?.type : undefined;
    const counts =
      type === "number" || ((type === "integer" || type === "money") && Number.isInteger(amount));
    if (!counts || Object.hasOwn(changes, name)) errors[name] = "invalid";
  }
  return errors;
}

/** The IDs an operation wants to point at, by field. */
function references(target: CollectionTable, values: Values) {
  return Object.entries(target.fields).flatMap(([name, field]) => {
    const value = values[name];
    return field.type === "reference" && value != null
      ? [{ name, collection: field.collection, ids: idsIn(value) }]
      : [];
  });
}

/** The published entries that these operations want to point at but no visitor could see. */
const findUnpublished = Effect.fnUntraced(function* (
  tables: Tables,
  published: Published,
  operations: readonly Operation[],
) {
  const wanted = new Map<string, Set<string>>();
  for (const input of operations) {
    const values =
      input.type === "create" ? input.values : input.type === "update" && input.changes;
    const target = tables.get(input.collection);
    for (const { collection, ids } of values && target ? references(target, values) : [])
      if (!tables.has(collection))
        wanted.set(collection, (wanted.get(collection) ?? new Set()).union(new Set(ids)));
  }
  const unpublished = new Map<string, ReadonlySet<string>>();
  if (Option.isSome(published))
    for (const [collection, ids] of wanted) {
      const known = yield* published.value.known(collection, [...ids]);
      unpublished.set(collection, ids.difference(new Set(known)));
    }
  return unpublished;
});

type Refusal = Pick<typeof refusals.$inferSelect, "operation" | "reason" | "field">;

/** A record that is gone also fails its other checks, so report the first reason that applies. */
const precedence: readonly Refusal["reason"][] = [
  "missing",
  "conflict",
  "unmet",
  "reference",
  "media",
  "min",
  "max",
];

/** A repeated key means the whole commit already happened, whatever else has changed since. */
function mostSpecific(found: readonly Refusal[]) {
  const repeated = found.find(({ reason }) => reason === "exists");
  if (repeated) return repeated;
  return found.toSorted(
    (a, b) =>
      a.operation - b.operation || precedence.indexOf(a.reason) - precedence.indexOf(b.reason),
  )[0];
}

/** Whether a stored record does not point at all of these entries yet. */
function isNew(target: CollectionTable, id: string, name: string, ids: readonly string[]) {
  const links = target.links.get(name)?.table;
  const column = target.columns.get(name)?.column;
  const kept = links
    ? sql`SELECT ${links.target} FROM ${links} WHERE ${links.record} = ${id}`
    : sql`SELECT ${column} FROM ${target.table}
        WHERE ${target.table.id} = ${id} AND ${column} IS NOT NULL`;
  return sql`EXISTS (SELECT 1 FROM json_each(${JSON.stringify(ids)}) AS wanted
    WHERE wanted.value NOT IN (${kept}))`;
}

const duplicate = Effect.fnUntraced(function* (tables: Tables, error: DatabaseError) {
  if (error.constraint?.kind !== "unique") return yield* error;
  const { columns, index } = error.constraint;
  if (index !== undefined)
    for (const target of tables.values()) {
      const rule = indexRules(target, layout(tables)).find(({ name }) => name === index);
      const { collection, tableName } = target;
      // The next release may have added a rule that this one does not know.
      if (rule || index.startsWith(`${tableName}:one_per_`))
        return { status: "duplicate", collection, fields: rule?.fields ?? [] } as const;
    }
  const [owner] = columns[0]?.split(".") ?? [];
  const target = [...tables.values()].find(({ tableName }) => tableName === owner);
  if (!target) return yield* error;
  const names = new Map([...target.columns].map(([name, { key }]) => [key, name]));
  const fields = columns.map((column) => {
    const key = column.slice(target.tableName.length + 1);
    return names.get(key) ?? key;
  });
  return { status: "duplicate", collection: target.collection, fields } as const;
});

/** SQLite does not say which record still points at the one to delete. */
const stillReferenced = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  tables: Tables,
  operations: readonly Operation[],
  error: DatabaseError,
) {
  for (const [operation, { type, collection, id }] of operations.entries()) {
    if (type !== "delete") continue;
    for (const { collection: by, columns, links } of tables.values()) {
      const pointers = [
        ...[...columns.values()].map(({ field, column }) => ({ field, column })),
        ...[...links.values()].map(({ field, table }) => ({ field, column: table.target })),
      ];
      for (const { field, column } of pointers) {
        if (field.type !== "reference" || field.collection !== collection) continue;
        const found = yield* run(
          db
            .select({ found: sql`1` })
            .from(column.table)
            .where(eq(column, id))
            .limit(1),
        );
        if (found.length) return { status: "referenced", operation, by } as const;
      }
    }
  }
  // A collection or a field that only another release has can still hold the reference.
  const operation = operations.findIndex(({ type }) => type === "delete");
  return operation < 0 ? yield* error : ({ status: "referenced", operation } as const);
});

/**
 * Saves every operation or none, in the order given.
 *
 * D1 cannot stop a batch when an update matches no rows. So the first statements record
 * any reason to refuse, every write requires that none was recorded, and the last
 * statement removes the reasons and returns them.
 */
export const commit = Effect.fnUntraced(function* (
  database: Database["Service"],
  tables: Tables,
  operations: readonly [Operation, ...Operation[]],
  published: Published,
  media: Media["Service"] | undefined,
): Effect.fn.Return<CommitResult, Error> {
  const { db, batch } = database;
  const unpublished = yield* findUnpublished(tables, published, operations);
  const id = crypto.randomUUID();
  const savedAt = new Date().toISOString();
  const allowed = notExists(
    db
      .select({ found: sql`1` })
      .from(refusals)
      .where(eq(refusals.commit, id)),
  );
  const checks: Statement[] = [];
  const writes: Statement[] = [];
  const created = new Set<string>();

  for (const [operation, input] of operations.entries()) {
    const target = yield* findTable(tables, input.collection);
    const { table } = target;
    const values =
      input.type === "create"
        ? withDefaults(target.fields, input.values)
        : input.type === "update"
          ? (input.changes ?? {})
          : {};
    const errors =
      input.type === "create"
        ? validateValues(target.fields, values, true)
        : input.type === "update"
          ? updateProblems(target.fields, input)
          : {};
    if (Object.keys(errors).length) return { status: "invalid", operation, errors };

    const refuse = (reason: Refusal["reason"], condition: SQL, field: string | null = null) =>
      checks.push(
        db
          .insert(refusals)
          .select(sql`SELECT ${id}, ${operation}, ${reason}, ${field} WHERE ${condition}`),
      );
    const unless = (condition?: SQL) =>
      notExists(
        db
          .select({ found: sql`1` })
          .from(table)
          .where(and(eq(table.id, input.id), condition)),
      );
    if (input.type !== "create") {
      refuse("missing", unless());
      if (input.ifVersion !== undefined)
        refuse("conflict", unless(eq(table.version, input.ifVersion)));
      if (input.if) refuse("unmet", unless(yield* filterBy(database, queryable(target), input.if)));
    } else if (input.key !== undefined) {
      refuse(
        "exists",
        exists(
          db
            .select({ found: sql`1` })
            .from(table)
            .where(eq(table.createKey, input.key)),
        ),
      );
    }
    // A record can point at itself, or at one an earlier operation creates.
    if (input.type === "create") created.add(JSON.stringify([input.collection, input.id]));
    for (const { name, collection, ids } of references(target, values)) {
      const other = tables.get(collection);
      const known = ids.filter((item) => !created.has(JSON.stringify([collection, item])));
      if (other && known.length)
        refuse(
          "reference",
          sql`EXISTS (SELECT 1 FROM json_each(${JSON.stringify(known)}) AS wanted
            WHERE wanted.value NOT IN (SELECT ${other.table.id} FROM ${other.table}))`,
          name,
        );
      const hidden = ids.filter((item) => unpublished.get(collection)?.has(item));
      // Staff may withdraw an entry that a record already points at. The record keeps it.
      if (hidden.length)
        refuse(
          "reference",
          input.type === "create" ? sql`1` : isNew(target, input.id, name, hidden),
          name,
        );
    }

    for (const file of media ? mediaReferences(target.fields, values) : [])
      if (media) refuse("media", not(media.present([file])), file.path);

    const added = new Map<string, SQL>();
    for (const [name, amount] of input.type === "update" ? Object.entries(input.by ?? {}) : []) {
      const { column, field, fallback = 0 } = target.columns.get(name) ?? {};
      if (!column || !field) continue;
      const total = sql`coalesce(${column}, ${fallback}) + ${amount}`;
      added.set(name, total);
      const { min, max } = limitsOf(field);
      if (min !== undefined) refuse("min", not(unless(lt(total, min))), name);
      if (max !== undefined) refuse("max", not(unless(gt(total, max))), name);
    }

    if (input.type === "check") continue;
    if (input.type === "delete") {
      writes.push(db.delete(table).where(and(eq(table.id, input.id), allowed)));
      continue;
    }
    const stored = { version: crypto.randomUUID(), updatedAt: savedAt };
    if (input.type === "create") {
      const { id: record, key: createKey } = input;
      const row = { ...values, ...stored, id: record, createdAt: savedAt, createKey };
      writes.push(insertIf(db, table, row, allowed).returning());
    } else {
      const changed = Object.entries(values).filter(([name]) => target.columns.has(name));
      writes.push(
        db
          .update(table)
          .set({ ...Object.fromEntries([...changed, ...added]), ...stored })
          .where(and(eq(table.id, input.id), allowed))
          .returning(),
      );
    }
    for (const [name, links] of target.links) {
      const ids = values[name];
      if (ids === undefined) continue;
      if (input.type === "update")
        writes.push(db.delete(links.table).where(and(eq(links.table.record, input.id), allowed)));
      writes.push(insertLinks(db, links, input.id, Array.isArray(ids) ? ids : [], allowed));
    }
  }

  const refused = db
    .delete(refusals)
    .where(eq(refusals.commit, id))
    .returning({ operation: refusals.operation, reason: refusals.reason, field: refusals.field });
  const [first, ...rest] = [...checks, ...writes];
  const outcome = yield* batch(first ? [first, ...rest, refused] : [refused]).pipe(
    Effect.map((results) => ({ results })),
    Effect.catchIf(
      (error) => error.constraint?.kind === "unique",
      (error) => duplicate(tables, error),
    ),
    Effect.catchIf(
      (error) => error.constraint?.kind === "reference",
      (error) => stillReferenced(database, tables, operations, error),
    ),
  );
  if ("status" in outcome) return outcome;
  const { results } = outcome;
  const found: readonly Refusal[] = results.at(-1);
  const refusal = mostSpecific(found);
  if (refusal) {
    const { operation, reason } = refusal;
    if (reason === "reference" || reason === "media" || reason === "min" || reason === "max")
      return {
        status: "invalid",
        operation,
        errors: Object.fromEntries(
          found.flatMap(({ operation: other, reason, field }) =>
            other === operation && field ? [[field, reason]] : [],
          ),
        ),
      };
    if (reason !== "exists") return { status: reason, operation };
    const input = operations[operation];
    const target = yield* findTable(tables, input?.collection ?? "");
    const key = input?.type === "create" ? (input.key ?? "") : "";
    const rows: readonly Row[] = yield* database.run(
      db.select().from(target.table).where(eq(target.table.createKey, key)),
    );
    const [record] = yield* toRecords(database, target, rows);
    return record ? { status: "exists", operation, record } : { status: "conflict", operation };
  }

  const [only, ...others] = operations;
  // Reading a record back can fail, which would report a saved batch as an error.
  if (others.length || only.type === "check" || only.type === "delete")
    return { status: "saved", record: null };
  const target = yield* findTable(tables, only.collection);
  const rows: readonly Row[] = results[checks.length];
  const [record = null] = yield* toRecords(database, target, rows);
  return { status: "saved", record };
});
