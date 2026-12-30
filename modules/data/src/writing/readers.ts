import { labelOf, permissionToSee, type Permission, type SiteDefinition } from "@repo/definition";
import { holdsMoney, type Stored } from "@repo/fields";
import { Call, fieldIsLocked, mayDo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { checkLinks } from "../reading/references.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";

/**
 * What a member of staff needs to see all of a record in Studio. Whoever gives it to an account gives
 * all of it, because the site shows a reader what Studio hides: an amount, or a field that is the
 * site's own.
 */
export const neededToSeeAll = (
  site: SiteDefinition,
  { name, definition }: Collection,
): readonly Permission[] => {
  const fields = Object.values(definition.fields);
  return [
    permissionToSee(site, name),
    ...(fields.some(holdsMoney) ? ["payments.read" as const] : []),
    ...(fields.some((field) => "staff" in field && field.staff === "hidden")
      ? ["staff.edit" as const]
      : []),
  ];
};

/** Refuses a new reader from staff who don't see all of the record. It could be themselves. */
export const checkReaders = Effect.fnUntraced(function* (
  collection: Collection,
  before: Stored,
  after: Stored,
) {
  const { staff, release } = yield* Call;
  if (!staff) return;
  const needed = neededToSeeAll(release.definition, collection);
  const seesAll = needed.every((one) => mayDo(staff, one));
  for (const name of collection.definition.readers ?? []) {
    const stored = collection.fields.get(name);
    const now = stored && (after[stored.key] ?? null);
    if (!stored || now === null || now === (before[stored.key] ?? null)) continue;
    if (!seesAll) return yield* fieldIsLocked(name, labelOf(name, stored.field));
    yield* checkLinks(fieldsOf(collection.definition), after);
  }
});
