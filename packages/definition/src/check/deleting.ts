import type { SiteDefinition } from "../site/site.ts";

/** Two collections whose records would delete each other can't be emptied in one pass. */
export function checkDeleting({ collections }: Pick<SiteDefinition, "collections">) {
  const deletes = (name: string) =>
    Object.entries(collections).flatMap(([from, { fields }]) =>
      Object.values(fields).some(
        (field) =>
          field.kind === "reference" && field.to === name && field.whenDeleted === "delete",
      ) && from !== name
        ? [from]
        : [],
    );
  const follow = (name: string, seen: readonly string[]): readonly string[] | undefined => {
    if (seen.includes(name)) return seen.slice(seen.indexOf(name));
    for (const next of deletes(name)) {
      const circle = follow(next, [...seen, name]);
      if (circle) return circle;
    }
    return undefined;
  };
  for (const name of Object.keys(collections)) {
    const circle = follow(name, []);
    if (circle)
      return [
        `${circle.join(" and ")} delete each other. Use whenDeleted: "refuse" or "clear" in one of them.`,
      ];
  }
  return [];
}
