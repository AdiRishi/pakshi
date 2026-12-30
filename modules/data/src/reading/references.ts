import type { FieldDefinition, Fields } from "@repo/definition";
import { changesHiddenLinks, projectedReference, type Scalar, type Stored } from "@repo/fields";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { SiteCollections } from "../schema/collections.ts";
import { forStaff } from "../texts/staff/index.ts";
import { pointsInto, referencesIn } from "../titles/references.ts";
import { findTargets } from "./missing.ts";
import { isStaffWork, linkedIds } from "./scope.ts";

export function visibleLinks(
  collections: SiteCollections,
  rows: readonly { readonly collection: string; readonly id: string }[],
) {
  const visible = new Set(rows.map(({ collection, id }) => `${collection}/${id}`));
  return (to: string, id: string) => !collections.get(to)?.staffScope || visible.has(`${to}/${id}`);
}

const protectedLinks = Effect.fnUntraced(function* (fields: Fields, rows: readonly Stored[]) {
  const call = yield* Call;
  if (!isStaffWork(call)) return;
  const scoped = (to: string) => !!call.release.definition.collections[to]?.staffScope;
  if (!pointsInto(fields, scoped)) return;
  const references = rows.flatMap((stored) => referencesIn(fields, stored, scoped));
  const status = yield* findTargets(references, call);
  return {
    references,
    canReference: (to: string, id: string) => !scoped(to) || status({ to, id }) === "readable",
    canReplace: (to: string, id: string) => !scoped(to) || status({ to, id }) !== "hidden",
  };
});

export const readableLinks = (fields: Fields, rows: readonly Stored[]) =>
  Effect.map(protectedLinks(fields, rows), (links) => links?.canReference);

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
) {
  if (field?.kind !== "reference" || !isStaffWork(call)) return value;
  const target = collections.get(field.to);
  if (!target?.staffScope) return value;
  return projectedReference(field, value, linkedIds(target, call), bind);
}
