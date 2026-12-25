import type { FieldDefinition } from "./fields.ts";

/** A list of nothing but pictures, whose first one can stand for the whole entry. */
export const isGallery = (field: FieldDefinition) => {
  if (field.kind !== "list") return false;
  const [only, ...others] = Object.values(field.fields);
  return only?.kind === "image" && others.length === 0;
};
