import { type FieldDefinition, type Fields, isOptional } from "@repo/definition";

import { itemsIn, matchingItem, storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { isNothing } from "../stored/scalars.ts";
import type { Stored } from "../stored/values.ts";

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
 * Private fields omitted from a replacement, such as "door.code". Compare stored values so that
 * a translation that already kept a shared field doesn't count as an omission. With `before`,
 * report only values that would be lost. Removing an item takes its private fields with it.
 */
export function privateLeftOut(
  fields: Fields,
  after: Stored,
  before?: Stored,
  prefix = "",
): readonly LeftOut[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    if (field.kind === "richText" && !field.blocks) return [];
    const key = keyOf(name, field);
    const value = after[key];
    if (value === undefined || value === null) return [];
    const items = itemsIn(field, value);
    if (!items.length) return [];
    const known = before && matchingItem(itemsIn(field, before[key] ?? null));
    return items.flatMap((item, index) => {
      const old = known?.(item);
      if (known && !old) return [];
      const place = field.kind === "group" ? "" : `.${index + 1}`;
      const path = `${prefix}${name}${place}.`;
      const missing = Object.entries(item.fields).flatMap(([part, one]) => {
        if (!("private" in one && one.private) || keyOf(part, one) in item.values) return [];
        if (old && !isLost(part, one, old)) return [];
        return [{ path: path + part, canBeEmpty: isOptional(one) }];
      });
      return [...missing, ...privateLeftOut(item.fields, item.values, old, path)];
    });
  });
}
