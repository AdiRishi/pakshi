import type { FieldDefinition, Fields } from "./fields.ts";

/** Whether each language has its own value. The others have one for all languages. */
export const isTranslated = (field: FieldDefinition) =>
  "translated" in field && field.translated === true;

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
