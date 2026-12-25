import { storedName, type FieldDefinition } from "@repo/definition";

/** SQLite doesn't tell `courseId` from `courseid`, so capitals are written as `_`. */
export const nameInSql = (name: string) =>
  name.replaceAll("_", "__").replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);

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
    case "reference":
      return `${field.many ? "references" : "reference"}:${field.to}`;
    default:
      return field.kind;
  }
}

/**
 * What a value is kept under: the first name of its field and what it holds, such as `price:money:gbp`. A
 * field that changes its kind so gets another place, instead of a value that it can't read.
 */
export const keyOf = (name: string, field: FieldDefinition) =>
  `${nameInSql(storedName(name, field))}:${contentsOf(field)}`;
