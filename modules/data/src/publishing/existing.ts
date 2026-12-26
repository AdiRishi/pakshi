import type { Json } from "@repo/definition/wire";
import type { Stored, StoredValue } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { Collections } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";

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
  const all = yield* (yield* Collections).all;
  const cleared = [...collection.fields.values()].flatMap(({ key, field }) => {
    const target =
      field.kind === "reference" && field.whenDeleted === "clear" ? all.get(field.to) : undefined;
    const ids = [...values.values()].flatMap((stored) => idsIn(stored[key] ?? null));
    return target && ids.length ? [{ key, target, ids: JSON.stringify(ids) }] : [];
  });
  if (!cleared.length) return values;
  const found = yield* Effect.forEach(cleared, ({ target, ids }) =>
    readIds(
      isContent(target.definition)
        ? sql`SELECT id FROM pakshi_entries WHERE collection = ${target.name}
            AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(${ids}))`
        : sql.unsafe(
            `SELECT id FROM ${identifier(target.table)}
              WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))`,
            [ids],
          ),
    ),
  );
  const there = new Map(
    cleared.map(({ key }, index) => [key, new Set((found[index] ?? []).map(({ id }) => id))]),
  );
  const clean = (key: string, value: StoredValue): StoredValue => {
    const known = there.get(key);
    if (!known || value === null) return value;
    if (Array.isArray(value)) return idsIn(value).filter((id) => known.has(id));
    return idsIn(value).some((id) => known.has(id)) ? value : null;
  };
  return new Map(
    [...values].map(([language, stored]): [string, Stored] => [
      language,
      Object.fromEntries(Object.entries(stored).map(([key, value]) => [key, clean(key, value)])),
    ]),
  );
});
