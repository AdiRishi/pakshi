import { isPrivate } from "../fields/fields.ts";
import { searchableKinds, searchFields, searchIndexes } from "../site/search.ts";
import type { SiteDefinition } from "../site/site.ts";

export function checkSearch(site: Pick<SiteDefinition, "search" | "collections" | "format">) {
  if (!site.search || site.format < 7) return [];
  const problems: string[] = [];
  for (const [name, selection] of Object.entries(site.search)) {
    const collection = site.collections[name];
    if (collection?.made !== "content" && !(collection?.made === "single" && collection.path)) {
      problems.push(`search.${name} needs content() or a single() with a path.`);
      continue;
    }
    if (Array.isArray(selection) || !Object.keys(selection).length) {
      problems.push(
        `In search.${name}, choose fullText, semantic or both for each field to search.`,
      );
      continue;
    }
    for (const [key, choice] of Object.entries(searchFields(site, name))) {
      const field = collection.fields[key];
      const path = `search.${name}.${key}`;
      if (!field || !searchableKinds.some((kind) => kind === field.kind))
        problems.push(`${path} needs a field with words.`);
      else if (isPrivate(field) && choice !== "fullText")
        problems.push(`${path} is private. Use fullText or leave it out of search.`);
      else if (!searchIndexes.includes(choice))
        problems.push(`Choose fullText, semantic or both for ${path}.`);
    }
  }
  return problems;
}
