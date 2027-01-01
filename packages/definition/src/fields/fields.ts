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

/** What staff only read: the site's own code sets it, or Pakshi makes it. */
export const isSetBySite = (field: FieldDefinition) =>
  field.kind === "privateLink" ||
  field.kind === "slug" ||
  ("staff" in field && field.staff === "read");

/** Whether reads leave it out until the site's code asks for it with `withPrivate`. */
export const isPrivate = (field: FieldDefinition) => "private" in field && field.private === true;

/** The same field with other fields inside, at every place that has some. */
export function changeWithin(
  field: FieldDefinition,
  change: (fields: Fields, type?: string) => Fields,
): FieldDefinition {
  const each = (inside: { readonly [name: string]: Fields }) =>
    Object.fromEntries(
      Object.entries(inside).map(([type, fields]) => [type, change(fields, type)]),
    );
  switch (field.kind) {
    case "list":
    case "group":
      return { ...field, fields: change(field.fields) };
    case "blocks":
      return { ...field, types: each(field.types) };
    case "richText":
      return field.blocks ? { ...field, blocks: each(field.blocks) } : field;
    default:
      return field;
  }
}

/** Whether only Studio shows it. Whoever has a private link can open what it leads to. */
export const staysInStudio = (field: FieldDefinition) =>
  isPrivate(field) || field.kind === "privateLink";

/** The fields that an email to staff or a reply may quote, also inside a group or a list. */
export const openFields = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) =>
      staysInStudio(field) ? [] : [[name, changeWithin(field, openFields)]],
    ),
  );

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
