import { nameInSql, referenceKey, storedName, type FieldDefinition } from "@repo/definition";

/** The way back. */
export const nameFromSql = (name: string) =>
  name.replaceAll(/_([_a-z])/gu, (_, next: string) => (next === "_" ? "_" : next.toUpperCase()));

function contentsOf(field: FieldDefinition) {
  switch (field.kind) {
    case "text":
      return "text";
    // An option is a text, so a text field can become a choice and keep its values.
    case "select":
      return field.many ? "choices" : "text";
    case "money":
      return `money:${field.currency.toLowerCase()}`;
    default:
      return field.kind;
  }
}

/**
 * What a value is kept under: the first name of its field and what it holds, such as `price:money:gbp`. A
 * field that changes its kind so gets another place, instead of a value that it can't read.
 */
export function keyOf(name: string, field: FieldDefinition) {
  const stored = storedName(name, field);
  return field.kind === "reference"
    ? referenceKey(stored, field.to, field.many)
    : `${nameInSql(stored)}:${contentsOf(field)}`;
}
