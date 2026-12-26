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

/** Fields without `optional` in their options can never be empty. */
export const isOptional = (field: FieldDefinition) =>
  "optional" in field && field.optional === true;
