import { type FieldDefinition, type Fields, isOptional } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Predicate from "effect/Predicate";

import { itemDetails, itemsIn, matchingItem, storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { isNothing } from "../stored/scalars.ts";
import type { Stored, Values } from "../stored/values.ts";

const isObject = (value: Json | undefined): value is Values =>
  Predicate.isObject(value) && !Array.isArray(value);

interface LeftOut {
  readonly path: string;
  /** Whether `null` is a value for it. */
  readonly canBeEmpty: boolean;
}

/** Whether a field would have another value once it is left out, such as another than its default. */
function isLost(name: string, field: FieldDefinition, had: Stored) {
  const value = had[keyOf(name, field)] ?? null;
  return !isNothing(value) && JSON.stringify(value) !== JSON.stringify(storedOr(name, field, {}));
}

/** The items of a list that somebody sent, or a group as the only one, each with its place. */
function givenIn(field: FieldDefinition, value: Json | undefined) {
  if (field.kind === "group") return isObject(value) ? [{ place: "", given: value }] : [];
  if ((field.kind !== "list" && field.kind !== "blocks") || !Array.isArray(value)) return [];
  return value.flatMap((given: Json, index) =>
    // One without an ID is new, so nothing is lost with it.
    isObject(given) && given["id"] !== undefined ? [{ place: `.${index + 1}`, given }] : [],
  );
}

/**
 * The private fields that a write of their whole group or list leaves out, such as "door.code". A
 * read leaves them out too, so whoever sends back what they read doesn't know that they are there.
 * With `before`, it is only those that would lose a value. An item that isn't sent any more is deleted.
 */
export function privateLeftOut(
  fields: Fields,
  given: Values,
  before?: Stored,
  prefix = "",
): readonly LeftOut[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    if (field.kind !== "group" && field.kind !== "list" && field.kind !== "blocks") return [];
    const known = before && matchingItem(itemsIn(field, before[keyOf(name, field)] ?? null));
    return givenIn(field, given[name]).flatMap(({ place, given: item }) => {
      const path = `${prefix}${name}${place}.`;
      const details = itemDetails(field, item);
      const old = known?.(details);
      const inside = details.fields;
      if (!inside || (known && !old)) return [];
      const missing = Object.entries(inside).flatMap(([part, one]) => {
        const isPrivate = "private" in one && one.private === true;
        if (!isPrivate || part in item || (old && !isLost(part, one, old))) return [];
        return [{ path: path + part, canBeEmpty: isOptional(one) }];
      });
      return [...missing, ...privateLeftOut(inside, item, old, path)];
    });
  });
}
