import { fieldsIn, hiddenFields } from "@repo/definition";
import { fromScalar, type Stored } from "@repo/fields";

import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";

/**
 * Empties the values that `showIf` hides. They stay in the draft and in what is published, so they
 * come back when the field is shown again.
 */
export function withoutHidden(
  { definition, fields }: Collection,
  stored: Stored,
  language: string,
): Stored {
  if (!isContent(definition) || !definition.showIf) return stored;
  const hidden = hiddenFields(
    fieldsIn(fieldsOf(definition), language),
    definition.showIf,
    (name) => {
      const found = fields.get(name);
      const value = found && (stored[found.key] ?? null);
      return found && value !== undefined && value !== null ? fromScalar(found.field, value) : null;
    },
  );
  if (!hidden.size) return stored;
  const emptied = [...fields.values()].filter(({ name }) => hidden.has(name));
  return { ...stored, ...Object.fromEntries(emptied.map(({ key }) => [key, null])) };
}
