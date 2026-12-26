import type { CollectionDefinition } from "../site/site.ts";

/** The names in a path, such as "language" and "slug" in `/$language/news/$slug`. */
export const namesIn = (path: string) =>
  [...path.matchAll(/\$(\w+)/gu)].flatMap(([, name]) => name ?? []);

export function checkPath(collection: string, { made, path, fields }: CollectionDefinition) {
  if (path === undefined) return [];
  const slugs = Object.keys(fields).filter((name) => fields[name]?.kind === "slug");
  const names = namesIn(path).filter((name) => name !== "language");
  if (made === "single")
    return names.map(
      (name) =>
        `The path of ${collection} has $${name}, but there is only one ${collection}. Only $language can be in it.`,
    );
  const problems = names
    .filter((name) => name !== "id" && !slugs.includes(name))
    .map(
      (name) =>
        `The path of ${collection} has $${name}, but ${collection} has no slug with that name. ${slugs.length ? `Use $${slugs.join(" or $")}, or change the path.` : `Add ${name}: field.slug({ from: "title" }) to its fields, or change the path.`}`,
    );
  const nested = names.find((name) => {
    const field = fields[name];
    return field?.kind === "slug" && field.under !== undefined;
  });
  if (nested !== undefined && !path.endsWith(`/$${nested}`))
    problems.push(
      `The path of ${collection} goes on after $${nested}, which can have several parts, as in "about/team". Write $${nested} at the end.`,
    );
  if (!names.length)
    problems.push(
      `The path of ${collection} is the same for every entry. Add a slug, as in "${path}/$slug".`,
    );
  return problems;
}
