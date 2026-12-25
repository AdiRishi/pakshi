import type { FieldDefinition } from "../fields/fields.ts";

/** What `include` calls the entry that a reference points at, as in `courseId` and `course`. */
export function includedName(name: string, field: FieldDefinition): string | undefined {
  if (field.kind !== "reference") return undefined;
  if (field.many) return /^(.+)Ids$/u.exec(name)?.[1]?.concat("s");
  return /^(.+)Id$/u.exec(name)?.[1];
}
