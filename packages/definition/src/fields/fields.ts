import type { CollectionDefinition } from "../site/site.ts";
import type { FieldDefinition, Fields } from "./fields-schema.ts";

export type { FieldDefinition, Fields } from "./fields-schema.ts";

/** What somebody may do with a value: change it, only see it, or neither. */
export type May = "edit" | "read" | "hidden";

export type FieldKind = FieldDefinition["kind"];

/**
 * The fields of a form that a visitor fills in. One with `visitor: "hidden"` belongs to staff and to
 * the site's code.
 */
export const sentByVisitors = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([, field]) => !("visitor" in field && field.visitor === "hidden"),
    ),
  );

/** The name under which the values of a field are kept, which stays when the field is renamed. */
export const storedName = (name: string, { renamedFrom = name }: FieldDefinition) => renamedFrom;

/** SQLite doesn't tell `courseId` from `courseid`, so capitals are written as `_`. */
export const nameInSql = (name: string) =>
  name.replaceAll("_", "__").replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);

export const referenceKey = (name: string, to: string, many = false) =>
  `${nameInSql(name)}:${many ? "references" : "reference"}:${to}`;

/** Fields without `optional` in their options can never be empty. */
export const isOptional = (field: FieldDefinition) =>
  "optional" in field && field.optional === true;

/** Whether reads leave it out until the site's code asks for it with `withPrivate`. */
export const isPrivate = (field: FieldDefinition) => "private" in field && field.private === true;

export function isEmailDestination(source: CollectionDefinition, to: string) {
  if (to === "accountId") return source.made === "records" && source.owned;
  const field = source.fields[to];
  return (
    (field?.kind === "account" || (field?.kind === "text" && field.format === "email")) &&
    field.staff !== "hidden" &&
    !isPrivate(field)
  );
}

/** The recipient of an automatic reply must be an address the visitor entered. */
export const replyAddress = (fields: Fields) =>
  Object.entries(sentByVisitors(fields)).find(
    ([, field]) => field.kind === "text" && field.format === "email" && !isPrivate(field),
  )?.[0];

/** Only short, non-private answers may appear in a visitor's confirmation. */
export const replyFields = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(sentByVisitors(fields)).filter(([, field]) => {
      const isShort =
        (field.kind === "text" && !field.multiline && !field.format) ||
        (field.kind === "select" && !field.many) ||
        ["date", "datetime", "time", "number"].includes(field.kind);
      return isShort && !isPrivate(field);
    }),
  );
