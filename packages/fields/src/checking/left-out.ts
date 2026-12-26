import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import * as Predicate from "effect/Predicate";

import { itemsIn } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { isNothing } from "../stored/scalars.ts";
import type { Stored, Values } from "../stored/values.ts";

const isObject = (value: Json | undefined): value is Values =>
  Predicate.isObject(value) && !Array.isArray(value);

/**
 * The private fields that a write of their whole group leaves out, such as "door.code". A read leaves
 * them out too, so whoever sends back what they read doesn't know that they are there. With `before`,
 * it is only those that have a value.
 */
export function privateLeftOut(
  fields: Fields,
  given: Values,
  before?: Stored,
  prefix = "",
): readonly string[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const group = given[name];
    if (field.kind !== "group" || !isObject(group)) return [];
    const path = `${prefix}${name}.`;
    const had = before && (itemsIn(field, before[keyOf(name, field)] ?? null)[0]?.values ?? {});
    const missing = Object.entries(field.fields).flatMap(([inside, one]) => {
      const isKept = !had || !isNothing(had[keyOf(inside, one)] ?? null);
      const isPrivate = "private" in one && one.private === true;
      return isPrivate && !(inside in group) && isKept ? [path + inside] : [];
    });
    return [...missing, ...privateLeftOut(field.fields, group, had, path)];
  });
}
