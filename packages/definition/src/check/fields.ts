import type { FieldDefinition, Fields } from "../fields.ts";
import type { CollectionDefinition, SiteDefinition } from "../site.ts";
import { isDay, isTimeOfDay } from "../time-of-day.ts";
import { isTranslated } from "../translated.ts";

/**
 * Checks the fields of a collection, or with `made: null` those that a site adds to its accounts and
 * products.
 */
export function checkFields(
  name: string,
  all: Fields,
  { collections, languages }: Pick<SiteDefinition, "collections" | "languages">,
  made: CollectionDefinition["made"] | null,
) {
  const visit = (fields: Fields, path: string, nested: boolean): string[] =>
    Object.entries(fields).flatMap(([key, field]) => {
      const place = `${path}.${key}`;
      return [
        ...checkField(place, field, fields, collections, made),
        ...checkLanguagesOf(place, field, languages, made, nested),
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
    case "date":
      if (field.default !== undefined && !isDay(field.default))
        problems.push(
          `The default of ${place} is "${field.default}", which isn't a day. Write it as in "2027-02-14".`,
        );
      break;
    case "time":
      if (field.default !== undefined && !isTimeOfDay(field.default))
        problems.push(
          `The default of ${place} is "${field.default}", which isn't a time of day. Write it as in "09:00" or "18:30".`,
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

function checkLanguagesOf(
  place: string,
  field: FieldDefinition,
  languages: SiteDefinition["languages"],
  made: CollectionDefinition["made"] | null,
  nested: boolean,
) {
  if (isTranslated(field)) {
    if (made !== "content" && made !== "single")
      return [
        `${place} is translated, and only content and single have languages. Remove translated.`,
      ];
    if (nested)
      return [
        `${place} is translated inside a list, and a list is the same in every language. Remove translated, or use a translated field.richText with blocks instead of the list.`,
      ];
  }
  if (field.kind !== "text" || !(field.default instanceof Object)) return [];
  const given = Object.keys(field.default);
  if (!isTranslated(field))
    return [
      `${place} has a default for each language, but one value for all of them. Add translated: true, or give it one text.`,
    ];
  const missing = languages.filter((language) => !given.includes(language));
  const unknown = given.filter((language) => !languages.includes(language));
  return [
    ...(missing.length
      ? [`The default of ${place} has no text for ${missing.join(" and ")}. Add it.`]
      : []),
    ...(unknown.length
      ? [
          `The default of ${place} has a text for ${unknown.join(" and ")}, which isn't in languages. The site has ${languages.join(", ")}.`,
        ]
      : []),
  ];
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
