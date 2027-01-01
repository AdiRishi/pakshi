import { isPrivate } from "../fields/fields.ts";
import type { SiteDefinition } from "./site.ts";

type Selection = NonNullable<SiteDefinition["search"]>[string];
type Site = Pick<SiteDefinition, "collections" | "search">;
export const searchIndexes = ["fullText", "semantic", "both"] as const;
export type SearchFields = Readonly<Record<string, (typeof searchIndexes)[number]>>;
export const searchModes = ["fullText", "semantic", "hybrid"] as const;
export const searchableKinds = ["text", "richText", "transcript", "list", "blocks"] as const;

const isNames = (selection: Selection): selection is readonly string[] => Array.isArray(selection);

/** Releases through format 6 indexed every public field they named both ways. */
export function searchFields(site: Site, collection: string): SearchFields {
  const selection = site.search?.[collection];
  if (!selection) return {};
  if (!isNames(selection)) return selection;
  return Object.fromEntries(
    selection.map((name) => {
      const field = site.collections[collection]?.fields[name];
      return [name, field && isPrivate(field) ? "fullText" : "both"] as const;
    }),
  );
}

export const searchesByMeaning = (site: Site, collection: string) =>
  Object.values(searchFields(site, collection)).some((choice) => choice !== "fullText");

export const needsSearchIndex = (site: Site) =>
  Object.keys(site.search ?? {}).some((name) => searchesByMeaning(site, name));
