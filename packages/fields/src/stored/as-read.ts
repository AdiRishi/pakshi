import type { FieldDefinition, Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";

import { amountsOf, keptAmounts, storedPrice } from "../money.ts";
import { changeParts } from "../text/rich-text.ts";
import {
  blockFields,
  itemDetails,
  itemsIn,
  matchingItem,
  readItems,
  readText,
  storedOr,
} from "./decode.ts";
import { keyOf } from "./keys.ts";
import { storedInside, type Stored, type StoredValue } from "./values.ts";

type Item = NonNullable<ReturnType<typeof readItems>>[number];
/** What an item or a block has by itself: which one it is, and of which kind. */
const nameOf = ({ id = "", type }: Item) => ({ id, ...(type !== undefined && { type }) });

/**
 * What these fields read of some values, as it is stored. Another release may have saved more, and that
 * comes from `before`: in the values themselves, in each item, block and group that is in both, and the
 * currencies of a price.
 * Without `before` it isn't there. So nothing that a release doesn't show ever goes along unseen.
 */
export function asRead(fields: Fields, stored: Stored, before: Stored = {}): Stored {
  const known = new Map(
    Object.entries(fields).map(([name, field]) => [keyOf(name, field), field] as const),
  );
  return {
    ...Object.fromEntries(Object.entries(before).filter(([key]) => !known.has(key))),
    ...Object.fromEntries(
      Object.entries(stored).flatMap(([key, value]) => {
        const field = known.get(key);
        if (!field) return [];
        const read = value === null ? null : valueAsRead(field, value, before[key] ?? null);
        return [[key, read] as const];
      }),
    ),
  };
}

function valueAsRead(field: FieldDefinition, value: StoredValue, before: StoredValue): StoredValue {
  switch (field.kind) {
    case "list":
    case "blocks": {
      const previous = matchingItem(itemsIn(field, before));
      return itemsIn(field, value).map((item) => ({
        ...nameOf(item.values),
        ...asRead(item.fields, item.values, previous(item)),
      }));
    }
    case "group": {
      const [group = {}] = readItems(value) ?? [];
      const [other = {}] = readItems(before) ?? [];
      return [asRead(field.fields, storedInside(group), storedInside(other))];
    }
    case "richText": {
      const [document = null, plain = ""] = readText(value) ?? [];
      const previous = matchingItem(itemsIn(field, before));
      const read = changeParts(document, ({ type, attrs }) => {
        if (type === "image") return attrs;
        const item = itemDetails(field, attrs);
        return {
          ...attrs,
          values: asRead(item.fields ?? {}, storedInside(attrs.values), previous(item)),
        };
      });
      return [read, plain];
    }
    case "price": {
      const others = keptAmounts(before).filter(
        ({ $money: [, currency] }) => !field.currencies.includes(currency),
      );
      return storedPrice([...amountsOf(field, value), ...others]);
    }
    default:
      return value;
  }
}

/**
 * All that these fields say, as one text that is the same whenever a reader sees the same. A field that
 * is empty isn't in it, and one that was never saved says its default.
 */
export const wordsAsRead = (fields: Fields, stored: Stored) =>
  JSON.stringify(saidIn(fields, stored));

function saidIn(fields: Fields, stored: Stored): readonly Json[] {
  return Object.entries(fields).flatMap(([name, field]): Json[] => {
    const said = valueSaid(field, storedOr(name, field, stored));
    return said === null || (Array.isArray(said) && !said.length) ? [] : [[name, said]];
  });
}

function valueSaid(field: FieldDefinition, value: StoredValue): Json {
  if (value === null) return null;
  switch (field.kind) {
    case "list":
    case "blocks":
      return itemsIn(field, value).map(({ fields, values }) => [
        nameOf(values),
        saidIn(fields, values),
      ]);
    case "group":
      return saidIn(field.fields, storedInside(readItems(value)?.[0] ?? {}));
    case "richText":
      return changeParts(readText(value)?.[0] ?? null, ({ type, attrs }) =>
        type === "image"
          ? attrs
          : {
              id: attrs.id,
              block: attrs.block,
              said: saidIn(
                blockFields(field.blocks, attrs.block) ?? {},
                storedInside(attrs.values),
              ),
            },
      );
    case "price":
      return storedPrice(amountsOf(field, value));
    default:
      return value;
  }
}
