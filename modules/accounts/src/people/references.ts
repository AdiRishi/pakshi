import type { Fields, Where } from "@repo/definition";
import { storedOr, type Stored } from "@repo/fields";
import { Call, Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import { forStaff } from "../texts/staff/index.ts";

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** The data module knows where this release stores the directory field. */
export const RecordSelection = Context.Reference<
  (
    collection: string,
    kind?: "grants",
  ) => Effect.Effect<
    { readonly text: string; readonly values: readonly (string | number)[] },
    SqlError,
    Call
  >
>("@repo/accounts/RecordSelection", {
  defaultValue: () => () =>
    Effect.die(new Error("Reading a protected reference requires the site's collections.")),
});

export const needsSelection = (
  { staff, pressedBy, actor, release }: Call["Service"],
  collection: string,
) =>
  (staff !== null || pressedBy !== null || actor === "staff") &&
  !!release.definition.collections[collection]?.staffScope;

export const recordSelection = Effect.fnUntraced(function* (collection: string, kind?: "grants") {
  if (!needsSelection(yield* Call, collection)) return;
  return yield* (yield* RecordSelection)(collection, kind);
});

export interface LinkedRecord {
  readonly collection: string;
  readonly id: string;
}

/** Test the links on a page together, keeping IDs local to their collection. */
export const visibleRecords = Effect.fnUntraced(function* (
  links: readonly LinkedRecord[],
  kind?: "grants",
) {
  const { sql } = yield* Database;
  const visible = new Map<string, Set<string>>();
  for (const [collection, group] of Map.groupBy(links, (link) => link.collection)) {
    const selection = yield* recordSelection(collection, kind);
    if (!selection) continue;
    const ids = [...new Set(group.map(({ id }) => id))];
    const rows = yield* readIds(sql`SELECT id FROM (${sql.unsafe(selection.text, selection.values)})
      WHERE ${isOneOf(sql, "id", ids)}`);
    visible.set(collection, new Set(rows.map(({ id }) => id)));
  }
  return ({ collection, id }: LinkedRecord) => visible.get(collection)?.has(id) ?? true;
});

/**
 * The records that a filter names. A saved one can disclose an ID even when the list has no matches, so
 * it refuses those that this person may not see.
 */
export const checkNamedLinks = Effect.fnUntraced(function* (
  fields: Fields,
  where: Where,
  collection?: string,
) {
  const links = Object.entries(where).flatMap(([name, asked]) => {
    const field = fields[name];
    const target = name === "id" ? collection : field?.kind === "reference" ? field.to : undefined;
    if (!target) return [];
    const values =
      typeof asked === "object" && asked !== null
        ? Object.entries(asked).flatMap(([operator, value]) =>
            name !== "id" || operator === "in" || operator === "not" || operator === "notIn"
              ? value
              : [],
          )
        : [asked];
    return values.flatMap((id) => (typeof id === "string" ? [{ collection: target, id }] : []));
  });
  if (links.length && !links.every(yield* visibleRecords(links)))
    return yield* staffRefusal("not_allowed", forStaff.said("person.noSet"));
  return links;
});

export const accountLinks = Effect.fnUntraced(function* (fields: Fields, rows: readonly Stored[]) {
  const links = Object.entries(fields).flatMap(([name, field]) => {
    if (field.kind !== "reference") return [];
    return rows.flatMap((row) =>
      [storedOr(name, field, row)]
        .flat()
        .flatMap((id) => (typeof id === "string" ? [{ collection: field.to, id }] : [])),
    );
  });
  const visible = yield* visibleRecords(links);
  return (collection: string, id: string) => visible({ collection, id });
});
