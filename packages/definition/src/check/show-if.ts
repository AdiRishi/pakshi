import type { CollectionDefinition } from "../site/site.ts";
import { findCircle } from "./find.ts";

export function checkShowIf(name: string, { showIf = {} }: CollectionDefinition) {
  const circle = findCircle(Object.keys(showIf), (field) => Object.keys(showIf[field] ?? {}));
  return circle
    ? [
        `In ${name}, showIf goes in a circle: ${[...circle, ...circle.slice(0, 1)].join(" needs ")}. Remove one of these conditions.`,
      ]
    : [];
}
