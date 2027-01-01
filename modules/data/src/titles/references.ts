import type { Fields } from "@repo/definition";
import { linkedPage } from "@repo/definition/wire";
import {
  fieldsWithin,
  itemsIn,
  keyOf,
  linksWithin,
  type Stored,
  storedOr,
  textOf,
} from "@repo/fields";

import type { NestedPath } from "../schema/paths.ts";

export interface Reference {
  readonly to: string;
  readonly id: string;
  /** Anybody who writes a link can name anything in it, so nothing has checked what this points at. */
  readonly isLink?: true;
}

/** Where a field that names a person points. No collection of a site can have this name. */
export const people = "accounts";

/** What some values point at, also inside lists, blocks and texts. */
export function referencesIn(
  fields: Fields,
  stored: Stored,
  include?: (to: string, path: NestedPath) => boolean,
): readonly Reference[] {
  function visit(
    children: Fields,
    values: Stored,
    parent?: NestedPath,
    type: string | null = null,
  ): readonly Reference[] {
    return Object.entries(children).flatMap(([name, field]): readonly Reference[] => {
      const value = storedOr(name, field, values);
      if (value === null) return [];
      const key = keyOf(name, field);
      const path: NestedPath = parent ? [...parent, { type, key }] : [key];
      if (field.kind === "reference") {
        if (include && !include(field.to, path)) return [];
        return (Array.isArray(value) ? value : [value]).map((id) => ({
          to: field.to,
          id: textOf(id),
        }));
      }
      if (field.kind === "account") return [{ to: people, id: textOf(value) }];
      return itemsIn(field, value).flatMap((item) =>
        visit(item.fields, item.values, path, item.type),
      );
    });
  }
  return visit(fields, stored);
}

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
