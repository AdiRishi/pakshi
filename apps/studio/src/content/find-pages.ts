import type { SearchFound } from "@repo/ui";

import { api } from "../api.ts";

/** A page of the website, as a field where somebody picks one has it. */
export const valueOfPage = (page: { readonly collection: string; readonly id: string }) =>
  `${page.collection} ${page.id}`;
export function pageOfValue(value: string) {
  const [collection = "", ...id] = value.split(" ");
  return { collection, id: id.join(" ") };
}

/** Entries that have a page of their own, by their titles. */
export const findPages: SearchFound = async (search, { signal, page }) => {
  const found = await api.call("pages.find", { search: search.trim() || null, page }, { signal });
  return {
    items: found.items.map(({ title, label, ...one }) => ({
      value: valueOfPage(one),
      label: title,
      ...(label !== title && { hint: label }),
    })),
    hasMore: found.hasMore,
  };
};
