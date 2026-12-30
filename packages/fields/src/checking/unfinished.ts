import type { FieldDefinition, Fields } from "@repo/definition";

import { blockFields, itemsIn, readItems, readText } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { type Stored, storedInside, type StoredValue } from "../stored/values.ts";
import { changeParts } from "../text/rich-text.ts";
import { problemsIn } from "./check.ts";

/**
 * The same values without the items, groups, blocks and pictures that aren't finished, so that a
 * page can show the rest. A text of its own that isn't finished stays as it is.
 */
export function withoutUnfinished(fields: Fields, stored: Stored): Stored {
  const cleaned = Object.entries(fields).flatMap(([name, field]) => {
    const key = keyOf(name, field);
    const value = stored[key] ?? null;
    return value === null ? [] : [[key, withoutParts(field, value)] as const];
  });
  return { ...stored, ...Object.fromEntries(cleaned) };
}

/** What is left of an item, or `undefined` if something in it is missing or wrong. */
function finishedItem(fields: Fields, item: Stored) {
  const cleaned = withoutUnfinished(fields, item);
  return problemsIn(fields, cleaned).length ? undefined : cleaned;
}

function withoutParts(field: FieldDefinition, value: StoredValue): StoredValue {
  switch (field.kind) {
    case "list":
    case "blocks":
      return itemsIn(field, value)
        .map(({ fields, values }) => finishedItem(fields, values))
        .filter((item) => item !== undefined);
    case "group": {
      const [group] = readItems(value) ?? [];
      const cleaned = group && finishedItem(field.fields, group);
      return cleaned ? [cleaned] : null;
    }
    case "richText": {
      const [document = null, plain = ""] = readText(value) ?? [];
      const cleaned = changeParts(document, ({ type, attrs }) => {
        if (type === "image") return attrs.image === null ? undefined : attrs;
        const values = finishedItem(
          blockFields(field.blocks, attrs.block) ?? {},
          storedInside(attrs.values),
        );
        return values && { ...attrs, values };
      });
      return [cleaned, plain];
    }
    default:
      return value;
  }
}
