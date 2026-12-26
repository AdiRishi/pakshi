import type { CollectionDefinition } from "../site/site.ts";
import type { WireText } from "../wire/wire.ts";
import type { FieldDefinition, Fields } from "./fields.ts";
import { differsByLanguage } from "./own-words.ts";

/**
 * Whether what staff write is the same in every language, so that it is online in all of them or in
 * none. The page of a `single` can still say something else to search engines in each.
 */
export const isSameEverywhere = ({
  made,
  fields,
  path,
}: Pick<CollectionDefinition, "made" | "fields"> & { readonly path?: string | null }) =>
  (made === "single" || !path) && !Object.values(fields).some(differsByLanguage);

/** Whether the default of a formatted text is the same in every language. */
export const hasOneText = (
  value: WireText | { readonly [language: string]: WireText },
): value is WireText => "$text" in value;

/** The default that a field has in each language, or nothing if there is one for all of them. */
export function defaultsOf(field: FieldDefinition) {
  if (field.kind === "text") return field.default instanceof Object ? field.default : undefined;
  if (field.kind !== "richText" || !field.default) return undefined;
  return hasOneText(field.default) ? undefined : field.default;
}

/** The field as one language has it: with the text in this language of a default that has several. */
export function fieldIn(field: FieldDefinition, language: string): FieldDefinition {
  if (field.kind === "text" && field.default instanceof Object) {
    const { default: inEach, ...rest } = field;
    const own = inEach[language];
    return own === undefined ? rest : { ...rest, default: own };
  }
  if (field.kind === "richText" && field.default && !hasOneText(field.default)) {
    const { default: inEach, ...rest } = field;
    const own = inEach[language];
    return own ? { ...rest, default: own } : rest;
  }
  if (field.kind === "list" || field.kind === "group")
    return { ...field, fields: fieldsIn(field.fields, language) };
  if (field.kind === "blocks") {
    const types = Object.entries(field.types).map(([type, fields]) => [
      type,
      fieldsIn(fields, language),
    ]);
    return { ...field, types: Object.fromEntries(types) };
  }
  return field;
}

export function fieldsIn(fields: Fields, language: string): Fields {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, fieldIn(field, language)]),
  );
}
