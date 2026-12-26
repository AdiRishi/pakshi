import type { FieldDefinition } from "../fields/fields.ts";

/**
 * What `include` calls the entry that a reference points at, as in `courseId` and `course`, or the
 * person that a field names, as in `cookId` and `cook`.
 */
export function includedName(name: string, field: FieldDefinition): string | undefined {
  if (field.kind !== "reference" && field.kind !== "account") return undefined;
  if (field.kind === "reference" && field.many) return /^(.+)Ids$/u.exec(name)?.[1]?.concat("s");
  return /^(.+)Id$/u.exec(name)?.[1];
}
