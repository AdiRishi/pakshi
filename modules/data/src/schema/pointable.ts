import { holdsMany } from "@repo/fields";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Reference } from "../titles/references.ts";
import type { SiteCollections } from "./collections.ts";
import { isContent, storedValue, type Collection } from "./layout.ts";
import { identifier, literal } from "./text.ts";

export const liveTarget = (table: string, id: string) =>
  `EXISTS (SELECT 1 FROM ${identifier(table)} WHERE id = ${id}
    AND deleted_at IS NULL AND held_until IS NULL)`;

export const hasLiveTargets = Effect.fnUntraced(function* (table: string, ids: readonly string[]) {
  const { sql } = yield* Database;
  const [missing] = yield* sql`SELECT 1 FROM json_each(${JSON.stringify(ids)}) asked
    WHERE NOT ${sql.literal(liveTarget(table, "asked.value"))} LIMIT 1`;
  return !missing;
});

/** What a reference may point at. Staff can point at an entry that isn't published yet. */
export function pointable(from: Collection, target: Collection, field: string) {
  const table = identifier(target.table);
  if (isContent(target.definition))
    return isContent(from.definition)
      ? `pakshi_entries o WHERE o.collection = ${literal(target.name)} AND o.deleted_at IS NULL`
      : `${table} o WHERE 1`;
  // A directory must already be live, even when a single payment holds both records.
  const scope = from.staffScope;
  const ordinary =
    scope?.directory === target.name ? ` AND ${field} <> ${literal(scope.name)}` : "";
  const isMine = isContent(from.definition) ? "" : ` OR (me.held_until IS NOT NULL${ordinary})`;
  return `${table} o WHERE o.deleted_at IS NULL AND (o.held_until IS NULL${isMine})`;
}

/** When moderation returns, a waiting record loses its old approval if a target has gone. */
export function deadReferences(
  collections: SiteCollections,
  approved: Collection,
  tables?: ReadonlySet<string>,
) {
  return [...approved.fields.values()].flatMap((stored) => {
    const { field } = stored;
    if (field.kind !== "reference") return [];
    const target = collections.get(field.to);
    if (!target) return [];
    const there = isContent(target.definition)
      ? `pakshi_entries t WHERE t.collection = ${literal(target.name)} AND t.deleted_at IS NULL`
      : `${identifier(target.table)} t WHERE t.deleted_at IS NULL`;
    const missing = (id: string) =>
      tables && !tables.has(target.table) && !isContent(target.definition)
        ? "1"
        : `NOT EXISTS (SELECT 1 FROM ${there} AND t.id = ${id})`;
    const value = storedValue(stored, "e");
    return holdsMany(field)
      ? [`EXISTS (SELECT 1 FROM json_each(${value}) one WHERE ${missing("one.value")})`]
      : [`(${value} IS NOT NULL AND ${missing(value)})`];
  });
}

export interface SavedReference extends Reference {
  readonly field: string;
  readonly held: boolean;
}

const readMissing = rowsOf(Schema.Struct({ field: Schema.String }));

/** Probe only IDs named on this page. A target can have changed tables under the same name. */
export const checkReferences = Effect.fnUntraced(function* (
  from: Collection,
  references: readonly SavedReference[],
  collections: SiteCollections,
  tables: ReadonlySet<string>,
) {
  const { sql } = yield* Database;
  for (const [to, group] of Map.groupBy(references, (ref) => ref.to)) {
    const target = collections.get(to);
    if (!target) continue;
    const source = sql.literal(pointable(from, target, "me.field"));
    for (let i = 0; i < group.length; i += 128) {
      const part = group.slice(i, i + 128);
      const ids = part.map(({ id, held, field }) => [id, held ? 1 : null, field]);
      const [missing] = tables.has(target.table)
        ? yield* readMissing(sql`SELECT me.field FROM (
          SELECT value ->> 0 AS id, value ->> 1 AS held_until, value ->> 2 AS field FROM json_each(${JSON.stringify(ids)})
        ) me WHERE NOT EXISTS (SELECT 1 FROM ${source} AND o.id = me.id) LIMIT 1`)
        : part;
      if (missing) {
        const { field } = missing;
        return yield* new Refusal({
          code: "invalid",
          collection: from.name,
          fields: [field],
          message: `${from.name}.${field} points to a missing entry in ${to}. Change the reference by ID before preparing this release.`,
        });
      }
    }
  }
});
