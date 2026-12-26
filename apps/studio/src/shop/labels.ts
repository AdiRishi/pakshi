import { categoriesCollection, productsCollection, type Fields } from "@repo/definition";

import type { Site } from "../shell/site.ts";
import type { words } from "./words.ts";

interface Named {
  readonly [name: string]: { readonly label: string; readonly help?: string };
}

/** Pakshi's own fields in the reader's language. `inside` is for those in a list or a group. */
const inWords = (fields: Fields, own: Named, inside: Named = {}): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, field]) => {
      const said = Object.hasOwn(own, name) ? own[name] : undefined;
      if (!said) return [name, field];
      const isNested = field.kind === "list" || field.kind === "group";
      return [
        name,
        { ...field, ...said, ...(isNested && { fields: inWords(field.fields, inside) }) },
      ];
    }),
  );

/**
 * Names what every shop has in the language of whoever reads it. What the site adds to a product has
 * the label that its author wrote.
 */
export function inStaffWords(site: Site, text: (typeof words)["en"]): Site {
  const { names } = site;
  return {
    ...site,
    collections: site.collections.map((collection) => {
      const { name, fields } = collection;
      if (name === productsCollection)
        return {
          ...collection,
          label: names["products"] ?? text.products,
          fields: inWords(fields, text.product, text.variant),
        };
      if (name === categoriesCollection)
        return {
          ...collection,
          label: names["categories"] ?? text.categories,
          fields: inWords(fields, text.category, text.rule),
        };
      return collection;
    }),
  };
}
