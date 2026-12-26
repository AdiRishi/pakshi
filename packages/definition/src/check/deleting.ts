import type { SiteDefinition } from "../site/site.ts";
import { findCircle } from "./find.ts";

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
  const circle = findCircle(Object.keys(collections), deletes);
  return circle
    ? [
        `${circle.join(" and ")} delete each other. Use whenDeleted: "refuse" or "clear" in one of them.`,
      ]
    : [];
}
