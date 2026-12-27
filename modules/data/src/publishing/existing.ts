import { selectedValues } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { Stored, StoredValue } from "@repo/fields";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

const idsIn = (value: Json): readonly string[] =>
  (Array.isArray(value) ? value : [value]).filter(Predicate.isString);

/**
 * Leaves out what references with `whenDeleted: "clear"` point at and is gone. When something is
 * deleted, that clears the pages, and a draft only when it is published.
 */
export const withoutDeleted = Effect.fnUntraced(function* (
  collection: Collection,
  values: ReadonlyMap<string, Stored>,
) {
  const { sql } = yield* Database;
  const all = yield* Collections.all;
  const cleared = [...collection.fields.values()].flatMap(({ key, field }) => {
    if (field.kind !== "reference" || field.whenDeleted !== "clear") return [];
    const target = all.get(field.to);
    const ids = [...values.values()].flatMap((stored) => idsIn(stored[key] ?? null));
    return target && ids.length ? [{ key, field, target, ids }] : [];
  });
  if (!cleared.length) return values;
  const found = yield* Effect.forEach(cleared, ({ key, field, target, ids }) => {
    const query = isContent(target.definition)
      ? sql`SELECT id FROM pakshi_entries WHERE collection = ${target.name}
          AND deleted_at IS NULL AND ${isOneOf(sql, "id", ids)}`
      : sql`SELECT id FROM ${sql(target.table)}
          WHERE deleted_at IS NULL AND ${isOneOf(sql, "id", ids)}`;
    return Effect.map(
      readIds(query),
      (rows) => [key, { field, ids: new Set(rows.map(({ id }) => id)) }] as const,
    );
  });
  const references = new Map(found);
  const clean = (key: string, value: StoredValue): StoredValue => {
    const known = references.get(key);
    if (!known || value === null) return value;
    const ids = idsIn(value);
    const kept = ids.filter((id) => known.ids.has(id));
    if (kept.length === ids.length) return value;
    return Array.isArray(value) ? selectedValues(known.field, kept) : null;
  };
  return new Map(
    [...values].map(([language, stored]): [string, Stored] => [
      language,
      Object.fromEntries(Object.entries(stored).map(([key, value]) => [key, clean(key, value)])),
    ]),
  );
});
