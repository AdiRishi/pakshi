import type { Fields } from "@repo/definition";
import { linkedPage } from "@repo/definition/wire";
import { fieldsWithin, itemsIn, keyOf, linksWithin, type Stored, textOf } from "@repo/fields";

export interface Reference {
  readonly to: string;
  readonly id: string;
  /** Anybody who writes a link can name anything in it, so nothing has checked what this points at. */
  readonly isLink?: true;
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

/** The same with the pages that its links lead to, for whoever shows all of them by their titles. */
export const namedBy = (fields: Fields, stored: Stored): readonly Reference[] => [
  ...referencesIn(fields, stored),
  ...linksWithin(stored).flatMap((link) => {
    const page = linkedPage(link);
    return page ? [{ to: page.collection, id: page.id, isLink: true as const }] : [];
  }),
];

/** Whether one of these fields can point at a matching collection. */
export const pointsInto = (fields: Fields, to: string | ((name: string) => boolean)): boolean =>
  Object.values(fields).some(
    (field) =>
      (field.kind === "reference" && (typeof to === "string" ? field.to === to : to(field.to))) ||
      fieldsWithin(field).some((inside) => pointsInto(inside, to)),
  );
