import type { FieldDefinition, Fields } from "../fields.ts";
import type { CollectionDefinition, SiteDefinition } from "../site.ts";

/**
 * Checks the fields of a collection, or with `made: null` those that a site adds to its accounts and
 * products.
 */
export function checkFields(
  name: string,
  all: Fields,
  { collections }: Pick<SiteDefinition, "collections">,
  made: CollectionDefinition["made"] | null,
) {
  const visit = (fields: Fields, path: string, nested: boolean): string[] =>
    Object.entries(fields).flatMap(([key, field]) => {
      const place = `${path}.${key}`;
      return [
        ...checkField(place, field, fields, collections, made),
        ...(nested
          ? checkNested(place, field, made === null ? "outside a collection" : "inside a list")
          : []),
        ...(field.kind === "list" ? visit(field.fields, place, true) : []),
        ...(field.kind === "blocks"
          ? Object.entries(field.types).flatMap(([type, inside]) =>
              visit(inside, `${place}.${type}`, true),
            )
          : []),
      ];
    });
  return visit(all, name, made === null);
}

function checkField(
  place: string,
  field: FieldDefinition,
  siblings: Fields,
  collections: SiteDefinition["collections"],
  made: CollectionDefinition["made"] | null,
): string[] {
  const isContent = made === "content" || made === "single";
  const names = Object.keys(collections);
  const problems = [];
  if ("translated" in field && field.translated && !isContent && made !== null)
    problems.push(
      `${place} is translated, and only content and single have languages. Remove translated.`,
    );
  switch (field.kind) {
    case "reference":
      if (!Object.hasOwn(collections, field.to))
        problems.push(
          `${place} points at "${field.to}", but there is no collection "${field.to}". The site has ${names.join(", ") || "none"}.`,
        );
      break;
    case "slug":
      if (siblings[field.from]?.kind !== "text")
        problems.push(
          `${place} is made from "${field.from}", which isn't a text field beside it. Name one in from.`,
        );
      if (made === "form") problems.push(`${place} is a slug, and a form has no pages. Remove it.`);
      break;
    case "transcript":
      if (field.from !== undefined && siblings[field.from]?.kind !== "file")
        problems.push(
          `${place} is made from "${field.from}", which isn't a file field beside it. Name one in from.`,
        );
      break;
    case "privateLink":
      if (!field.path.includes("$token"))
        problems.push(`${place} needs $token in its path, as in "/bookings/$token".`);
      if (isContent)
        problems.push(
          `${place} is a private link, and those are for records and forms. Remove it.`,
        );
      break;
    default:
  }
  return problems;
}

function checkNested(place: string, field: FieldDefinition, where: string) {
  if (field.kind === "slug" || field.kind === "privateLink")
    return [
      `${place} is a ${field.kind}, which doesn't work ${where}. Put it into a collection, beside its lists.`,
    ];
  if (
    field.kind === "reference" &&
    field.whenDeleted !== undefined &&
    field.whenDeleted !== "refuse"
  )
    return [
      `${place} has whenDeleted: "${field.whenDeleted}", which doesn't work ${where}. Put the reference into a collection, beside its lists, or leave whenDeleted out.`,
    ];
  return [];
}
