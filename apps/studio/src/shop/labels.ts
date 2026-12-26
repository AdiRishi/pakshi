import { categoriesCollection, productsCollection, type Fields } from "@repo/definition";

import type { Site } from "../shell/site.ts";
import type { words } from "./words.ts";

/**
 * Names what every shop has in the language of whoever reads it. What the site adds to a product has
 * the label that its author wrote.
 */
export function inStaffWords(site: Site, text: (typeof words)["en"]): Site {
  const labels = new Map([
    ["title", text.title],
    ["description", text.description],
    ["images", text.images],
    ["variants", text.variants],
    ["categoryIds", text.categories],
  ]);
  const ofCategory = new Map(Object.entries(text.category));
  const inCategories = (fields: Fields): Fields =>
    Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [name, { ...field, ...ofCategory.get(name) }]),
    );
  const ofVariant = new Map(Object.entries(text.variant));
  const inEachVariant = (fields: Fields): Fields =>
    Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [name, { ...field, ...ofVariant.get(name) }]),
    );
  const named = (fields: Fields): Fields =>
    Object.fromEntries(
      Object.entries(fields).map(([name, field]) => {
        const label = labels.get(name);
        if (label === undefined) return [name, field];
        return name === "variants" && field.kind === "list"
          ? [name, { ...field, label, fields: inEachVariant(field.fields) }]
          : [name, { ...field, label }];
      }),
    );
  const { names } = site;
  return {
    ...site,
    collections: site.collections.map((collection) => {
      const { name, fields } = collection;
      if (name === productsCollection)
        return { ...collection, label: names["products"] ?? text.products, fields: named(fields) };
      if (name === categoriesCollection)
        return {
          ...collection,
          label: names["categories"] ?? text.categories,
          fields: inCategories(fields),
        };
      return collection;
    }),
  };
}
