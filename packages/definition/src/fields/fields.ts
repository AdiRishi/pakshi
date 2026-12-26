import type { FieldDefinition } from "./fields-schema.ts";

export type { FieldDefinition, Fields } from "./fields-schema.ts";

/** What somebody may do with a value: change it, only see it, or neither. */
export type May = "edit" | "read" | "hidden";

export type FieldKind = FieldDefinition["kind"];

/** The name under which the values of a field are kept, which stays when the field is renamed. */
export const storedName = (name: string, { renamedFrom = name }: FieldDefinition) => renamedFrom;
