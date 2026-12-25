import type { CollectionDefinition, SiteDefinition } from "../site.ts";

export function checkCapacity(
  name: string,
  { capacity = [], fields }: CollectionDefinition,
  { collections }: Pick<SiteDefinition, "collections">,
) {
  return capacity.flatMap(({ max }) => {
    if (Number.isFinite(max)) return [];
    return Object.entries(max).flatMap(([reference, number]) => {
      const field = fields[reference];
      if (field?.kind !== "reference")
        return [`The capacity of ${name} names "${reference}", which isn't a reference in it.`];
      const there = collections[field.to]?.fields ?? {};
      if (there[number]?.kind === "number") return [];
      const numbers = Object.keys(there).filter((key) => there[key]?.kind === "number");
      return [
        `The capacity of ${name} takes its number from ${field.to}.${number}, which isn't a number field. ${numbers.length ? `Use ${numbers.join(" or ")}.` : `Add ${number}: field.number() to ${field.to}.`}`,
      ];
    });
  });
}
