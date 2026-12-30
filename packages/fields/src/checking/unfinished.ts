import type { FieldDefinition, Fields } from "@repo/definition";

import { itemDetails, itemsIn, matchingItem, readItems, readText } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { type Stored, storedInside, type StoredValue } from "../stored/values.ts";
import { changeParts } from "../text/rich-text.ts";
import { problemsIn } from "./check.ts";

/**
 * The same values without the items, groups, blocks and pictures that aren't finished, so that a
 * page can show the rest. A text of its own that isn't finished stays as it is.
 */
export function withoutUnfinished(fields: Fields, stored: Stored, before?: Stored): Stored {
  const cleaned = Object.entries(fields).flatMap(([name, field]) => {
    const key = keyOf(name, field);
    const value = stored[key] ?? null;
    return value === null ? [] : [[key, withoutParts(field, value, before?.[key])] as const];
  });
  return { ...stored, ...Object.fromEntries(cleaned) };
}

/** What is left of an item, or `undefined` if something in it is missing or wrong. */
function finishedItem(fields: Fields, item: Stored, before?: Stored) {
  const cleaned = withoutUnfinished(fields, item, before);
  return problemsIn(fields, cleaned, before).length ? undefined : cleaned;
}

function withoutParts(
  field: FieldDefinition,
  value: StoredValue,
  before?: StoredValue,
): StoredValue {
  const match = before ? matchingItem(itemsIn(field, before)) : undefined;
  switch (field.kind) {
    case "list":
    case "blocks":
      return itemsIn(field, value)
        .map((item) => finishedItem(item.fields, item.values, match?.(item)))
        .filter((item) => item !== undefined);
    case "group": {
      const [group] = readItems(value) ?? [];
      const cleaned = group && finishedItem(field.fields, group, readItems(before ?? null)?.[0]);
      return cleaned ? [cleaned] : null;
    }
    case "richText": {
      const [document = null, plain = ""] = readText(value) ?? [];
      const cleaned = changeParts(document, ({ type, attrs }) => {
        if (type === "image") return attrs.image === null ? undefined : attrs;
        const block = itemDetails(field, attrs);
        const values =
          block.fields && finishedItem(block.fields, storedInside(attrs.values), match?.(block));
        return values && { ...attrs, values };
      });
      return [cleaned, plain];
    }
    default:
      return value;
  }
}
