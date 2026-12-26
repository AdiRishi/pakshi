import type { CollectionDefinition } from "../site/site.ts";
import { firstDayKept } from "../values/retain.ts";

export function checkRetain(name: string, { retain, made }: CollectionDefinition) {
  if (retain === undefined) return [];
  if (made === "content" || made === "single")
    return [`${name} has retain, and staff decide how long content stays. Remove it.`];
  return firstDayKept(retain, "2000-01-01") === undefined
    ? [
        `The retain of ${name} is "${retain}". Write a number of days, months or years, as in "90 days" or "1 year", and no more than 100 years.`,
      ]
    : [];
}
