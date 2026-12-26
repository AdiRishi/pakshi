import type { FieldDefinition, Fields } from "@repo/definition";
import { itemsIn, keyOf, type Stored, textOf } from "@repo/fields";

export interface Reference {
  readonly to: string;
  readonly id: string;
}

/** Where a field that names a person points. No collection of a site can have this name. */
export const people = "accounts";

/** What some values point at, also inside lists, blocks and texts. */
export const referencesIn = (fields: Fields, stored: Stored): readonly Reference[] =>
  Object.entries(fields).flatMap(([name, field]): readonly Reference[] => {
    const value = stored[keyOf(name, field)] ?? null;
    if (value === null) return [];
    if (field.kind === "reference")
      return (Array.isArray(value) ? value : [value]).map((id) => ({
        to: field.to,
        id: textOf(id),
      }));
    if (field.kind === "account") return [{ to: people, id: textOf(value) }];
    return itemsIn(field, value).flatMap((item) => referencesIn(item.fields, item.values));
  });

/** The fields of a list's items, or those of each block. */
export function fieldsInside(field: FieldDefinition): readonly Fields[] {
  switch (field.kind) {
    case "list":
      return [field.fields];
    case "blocks":
      return Object.values(field.types);
    case "richText":
      return Object.values(field.blocks ?? {});
    default:
      return [];
  }
}

/** Whether one of these fields can point at that collection. */
export const pointsInto = (fields: Fields, to: string): boolean =>
  Object.values(fields).some(
    (field) =>
      (field.kind === "reference" && field.to === to) ||
      fieldsInside(field).some((inside) => pointsInto(inside, to)),
  );
