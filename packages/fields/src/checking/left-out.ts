import type { FieldDefinition, Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Predicate from "effect/Predicate";

import { itemsIn, storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { isNothing, isOptional } from "../stored/scalars.ts";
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

/**
 * The private fields that a write of their whole group leaves out, such as "door.code". A read leaves
 * them out too, so whoever sends back what they read doesn't know that they are there. With `before`,
 * it is only those that would lose a value.
 */
export function privateLeftOut(
  fields: Fields,
  given: Values,
  before?: Stored,
  prefix = "",
): readonly LeftOut[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const group = given[name];
    if (field.kind !== "group" || !isObject(group)) return [];
    const path = `${prefix}${name}.`;
    const had = before && (itemsIn(field, before[keyOf(name, field)] ?? null)[0]?.values ?? {});
    const missing = Object.entries(field.fields).flatMap(([inside, one]) => {
      const isPrivate = "private" in one && one.private === true;
      if (!isPrivate || inside in group || (had && !isLost(inside, one, had))) return [];
      return [{ path: path + inside, canBeEmpty: isOptional(one) }];
    });
    return [...missing, ...privateLeftOut(field.fields, group, had, path)];
  });
}
