import type { CollectionDefinition } from "../site/site.ts";
import type { FieldDefinition, Fields } from "./fields.ts";

/** Whether each language has its own value. The others have one for all languages. */
export const isTranslated = (field: FieldDefinition) =>
  "translated" in field && field.translated === true;

/**
 * Whether what staff write is the same in every language, so that it is online in all of them or in
 * none. The page of a `single` can still say something else to search engines in each.
 */
export const isSameEverywhere = ({
  made,
  fields,
  path,
}: Pick<CollectionDefinition, "made" | "fields"> & { readonly path?: string | null }) =>
  (made === "single" || !path) && !Object.values(fields).some(isTranslated);

/** The field as one language has it: with the text in this language of a default that has several. */
export function fieldIn(field: FieldDefinition, language: string): FieldDefinition {
  if (field.kind !== "text" || !(field.default instanceof Object)) return field;
  const { default: inEach, ...rest } = field;
  const own = inEach[language];
  return own === undefined ? rest : { ...rest, default: own };
}

export const fieldsIn = (fields: Fields, language: string): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, fieldIn(field, language)]),
  );
