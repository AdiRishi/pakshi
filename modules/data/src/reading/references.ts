import { type FieldDefinition, type Fields, permissionOn } from "@repo/definition";
import {
  directoriesOf,
  changesHiddenLinks,
  projectedReference,
  type Scalar,
  type Stored,
} from "@repo/fields";
import { Call, Database, mayDo, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { findCollection, type SiteCollections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { pointsInto, type Reference, referencesIn } from "../titles/references.ts";
import { findTargets } from "./missing.ts";
import { isStaffWork, linkedIds, type RecordAccess, staffSelection } from "./scope.ts";

export function visibleLinks(
  collections: SiteCollections,
  rows: readonly { readonly collection: string; readonly id: string }[],
) {
  const visible = new Set(rows.map(({ collection, id }) => `${collection}/${id}`));
  return (to: string, id: string) => !collections.get(to)?.staffScope || visible.has(`${to}/${id}`);
}

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** A report can name a directory label without permission to open the directory itself. */
export const mayShowReferences = Effect.fnUntraced(function* (
  references: readonly Reference[],
  from?: Collection,
) {
  if (!references.length) return true;
  const call = yield* Call;
  const directories = directoriesOf(call.release.definition);
  if (!directories.size) return true;
  const scoped = references.filter(({ to }) => call.release.definition.collections[to]?.staffScope);
  const status = yield* findTargets(scoped, call);
  if (scoped.some((one) => status(one) !== "readable")) return false;
  const staff = call.staff ?? call.initiator ?? null;
  const { sql } = yield* Database;
  for (const [to, some] of Map.groupBy(references, (one) => one.to)) {
    const sources = directories.get(to);
    if (!sources) continue;
    const local = from?.staffScope?.directory === to;
    if (!local && mayDo(staff, permissionOn(to, "read"))) continue;
    let remaining = [...new Set(some.map(({ id }) => id))];
    for (const name of local ? [from.name] : sources) {
      const source = yield* findCollection(name);
      const access = staffSelection(source, { directoryId: "asked.value" }, staff);
      const missing = yield* readIds(sql`SELECT asked.value AS id
        FROM json_each(${JSON.stringify(remaining)}) asked
        WHERE NOT (${sql.unsafe(access.text, access.values)})`);
      remaining = missing.map(({ id }) => id);
      if (!remaining.length) break;
    }
    if (remaining.length) return false;
  }
  return true;
});

const protectedLinks = Effect.fnUntraced(function* (
  fields: Fields,
  rows: readonly Stored[],
  restrict?: RecordAccess,
) {
  const call = yield* Call;
  if (!restrict && !isStaffWork(call)) return;
  const scoped = (to: string) => !!call.release.definition.collections[to]?.staffScope;
  if (!pointsInto(fields, scoped)) return;
  const references = rows.flatMap((stored) => referencesIn(fields, stored, scoped));
  const status = yield* findTargets(references, restrict ?? call);
  return {
    references,
    canReference: (to: string, id: string) => !scoped(to) || status({ to, id }) === "readable",
    canReplace: (to: string, id: string) => !scoped(to) || status({ to, id }) !== "hidden",
  };
});

export const readableLinks = (fields: Fields, rows: readonly Stored[], restrict?: RecordAccess) =>
  Effect.map(protectedLinks(fields, rows, restrict), (links) => links?.canReference);

export const replaceableLinks = (fields: Fields, before: Stored) =>
  Effect.map(protectedLinks(fields, [before]), (links) => links?.canReplace);

export const checkLinks = Effect.fnUntraced(function* (fields: Fields, ...rows: readonly Stored[]) {
  const links = yield* protectedLinks(fields, rows);
  if (links?.references.some(({ to, id }) => !links.canReference(to, id)))
    return yield* staffRefusal("invalid", forStaff.said("gone"));
});

export const checkLinkChanges = Effect.fnUntraced(function* (
  fields: Fields,
  changes: readonly { readonly before: Stored; readonly after: Stored }[],
) {
  const links = yield* protectedLinks(
    fields,
    changes.flatMap(({ before, after }) => [before, after]),
  );
  if (
    links &&
    changes.some(({ before, after }) => changesHiddenLinks(fields, before, after, links))
  )
    return yield* staffRefusal("invalid", forStaff.said("gone"));
});

/** A filter sees the same missing single and reduced list as the caller. */
export function referenceValue(
  collections: SiteCollections,
  call: Call["Service"],
  field: FieldDefinition | undefined,
  value: string,
  bind: (value: Scalar) => string,
  restrict?: RecordAccess,
) {
  if (field?.kind !== "reference" || (!restrict && !isStaffWork(call))) return value;
  const target = collections.get(field.to);
  if (!target?.staffScope) return value;
  return projectedReference(field, value, linkedIds(target, restrict ?? call), bind);
}
