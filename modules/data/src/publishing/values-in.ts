import type { FieldDefinition, Json } from "@repo/definition";

import { fieldsOf, keyOf, type Collection } from "../schema/layout.ts";
import { storedOr } from "../values/decode.ts";
import type { Stored } from "../values/encode.ts";
import type { Draft } from "./draft.ts";

export const isTranslated = (field: FieldDefinition) =>
  "translated" in field && field.translated === true;

/**
 * The values of an entry in one language. A field that became translated has its old value in the
 * first language, and one that no longer is keeps the text of the first language.
 */
export function valuesIn(
  { definition }: Collection,
  { shared, languages }: Draft,
  language: string,
  first: string,
): Stored {
  const values = Object.entries(fieldsOf(definition)).map(([name, field]): [string, Json] => {
    const key = keyOf(name, field);
    const value = isTranslated(field)
      ? (languages[language]?.[key] ?? (language === first ? shared[key] : undefined))
      : (shared[key] ?? languages[first]?.[key]);
    return [key, value ?? storedOr(name, field, {})];
  });
  return Object.fromEntries(values);
}
