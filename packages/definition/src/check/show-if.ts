import type { CollectionDefinition } from "../site/site.ts";

export function checkShowIf(name: string, { showIf = {} }: CollectionDefinition) {
  const follow = (field: string, seen: readonly string[]): readonly string[] | undefined => {
    if (seen.includes(field)) return [...seen.slice(seen.indexOf(field)), field];
    for (const next of Object.keys(showIf[field] ?? {})) {
      const circle = follow(next, [...seen, field]);
      if (circle) return circle;
    }
    return undefined;
  };
  for (const field of Object.keys(showIf)) {
    const circle = follow(field, []);
    if (circle)
      return [
        `In ${name}, showIf goes in a circle: ${circle.join(" needs ")}. Remove one of these conditions.`,
      ];
  }
  return [];
}
