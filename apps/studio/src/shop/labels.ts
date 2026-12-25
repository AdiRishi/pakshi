import { categoriesCollection, productsCollection, type Fields } from "@repo/definition";
import type { TFunction } from "i18next";

import type { Site } from "../shell/site.ts";

/**
 * Names what every shop has in the language of whoever reads it. What the site adds to a product has
 * the label that its author wrote.
 */
export function inStaffWords(site: Site, t: TFunction<"start">): Site {
  const labels = new Map([
    ["title", t("productFields.title")],
    ["description", t("productFields.description")],
    ["images", t("productFields.images")],
    ["variants", t("productFields.variants")],
    ["categoryIds", t("menu.categories")],
  ]);
  const named = (fields: Fields): Fields =>
    Object.fromEntries(
      Object.entries(fields).map(([name, field]) => {
        const label = labels.get(name);
        return [name, label === undefined ? field : { ...field, label }];
      }),
    );
  return {
    ...site,
    collections: site.collections.map((collection) => {
      const { name, fields } = collection;
      if (name === productsCollection)
        return { ...collection, label: t("menu.products"), fields: named(fields) };
      if (name === categoriesCollection)
        return { ...collection, label: t("menu.categories"), fields: named(fields) };
      return collection;
    }),
  };
}
