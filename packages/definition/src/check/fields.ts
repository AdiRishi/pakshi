import { isOptional, storedName, type FieldDefinition, type Fields } from "../fields/fields.ts";
import { isTranslated } from "../fields/own-words.ts";
import { decimalPlaces, defaultSelection, isBlankText } from "../fields/plain-rules.ts";
import { defaultsOf } from "../fields/translated.ts";
import { productsCollection } from "../site/shop.ts";
import type { CollectionDefinition, SiteDefinition } from "../site/site.ts";
import { isDay, isTimeOfDay } from "../values/time-of-day.ts";
import { findTwice } from "./find.ts";
import { isName } from "./names.ts";

/**
 * Checks fields in collections, accounts and products. Actions only share the selection defaults.
 */
export function checkFields(
  name: string,
  all: Fields,
  {
    collections,
    languages,
    accounts,
  }: Pick<SiteDefinition, "collections" | "languages" | "accounts">,
  made: CollectionDefinition["made"] | "action" | null,
) {
  /**
   * `where` is set for a field that isn't one of the collection's own. `parted` is the field around
   * it of which each language has its own, or a formatted text, which has no parts to share.
   */
  const visit = (
    fields: Fields,
    path: string,
    where: Where | null,
    parted: string | null = null,
  ): string[] =>
    Object.entries(fields).flatMap(([key, field]) => {
      const place = `${path}.${key}`;
      const around = parted ?? (isTranslated(field) || field.kind === "richText" ? place : null);
      const visitEach = (blocks: { readonly [name: string]: Fields }, inner: Where) =>
        Object.entries(blocks).flatMap(([block, inside]) =>
          visit(inside, `${place}.${block}`, inner, around),
        );
      const nested = [
        ...(field.kind === "list" ? visit(field.fields, place, "inside a list", around) : []),
        ...(field.kind === "group" ? visit(field.fields, place, "inside a group", around) : []),
        ...(field.kind === "blocks" ? visitEach(field.types, "inside a list") : []),
        ...(field.kind === "richText" ? visitEach(field.blocks ?? {}, "inside a text") : []),
      ];
      const defaults = field.kind === "select" ? checkSelectionDefault(place, field) : [];
      if (made === "action") return [...defaults, ...nested];
      return [
        ...checkField(place, field, fields, collections, made),
        ...defaults,
        ...checkRenamed(path, key, field, fields),
        ...checkLanguagesOf(place, field, languages, made, parted),
        ...(where ? checkNested(place, field, where, name === "accounts" && made === null) : []),
        ...("changeNeeds" in field && !(name === "accounts" && made === null)
          ? [`${place} has changeNeeds, and only a field of accounts can. Remove it.`]
          : []),
        ...checkWhoMay(place, field, made === "form" ? "visitors" : ownerOf(name, made), where),
        ...(field.kind === "account" && !accounts
          ? [
              `${place} names a person with an account, and the site has no accounts. Add accounts: { join: "anyone" } or "invited".`,
            ]
          : []),
        ...nested,
      ];
    });
  return visit(all, name, made === null ? "outside a collection" : null);
}

type Where = "inside a list" | "inside a group" | "inside a text" | "outside a collection";

/** Who gives these fields their values: a person for their account, staff, or the site's code. */
const ownerOf = (name: string, made: CollectionDefinition["made"] | null) =>
  made === null
    ? name === "accounts"
      ? "accounts"
      : "staff"
    : made === "content" || made === "single"
      ? "staff"
      : "site";

function checkSelectionDefault(place: string, field: Extract<FieldDefinition, { kind: "select" }>) {
  if (field.default === undefined) return [];
  const value = defaultSelection(field);
  const start = `The default of ${place}`;
  if (value === undefined)
    return [`${start} needs ${field.many ? "a list of choices" : "a single choice"}.`];
  const choices = typeof value === "string" ? [value] : value;
  if (!field.optional && (!choices.length || (typeof value === "string" && isBlankText(value))))
    return [`${start} needs at least one choice.`];
  if (field.max !== undefined && choices.length > field.max)
    return [`${start} has ${choices.length} choices. Choose at most ${field.max}.`];
  const unknown = choices.find((choice) => !field.options.includes(choice));
  return unknown === undefined
    ? []
    : [`${start} can't be "${unknown}". Choose from ${field.options.join(", ")}.`];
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
    case "blocks":
    case "richText": {
      const types = field.kind === "blocks" ? field.types : (field.blocks ?? {});
      const versions = field.versions ?? {};
      const seen = new Set<string>();
      for (const [name, { of, number }] of Object.entries(versions)) {
        const key = `${of} v${number}`;
        if (!Object.hasOwn(types, name) || !Object.hasOwn(types, of) || Object.hasOwn(versions, of))
          problems.push(
            `${place} needs the original block "${of}" beside "${name}". Keep both definitions.`,
          );
        if (seen.has(key))
          problems.push(`${place} declares ${key} twice. Give each version a different number.`);
        seen.add(key);
      }
      break;
    }
    case "reference":
      if (!Object.hasOwn(collections, field.to))
        problems.push(
          field.to === productsCollection
            ? `${place} points at a product, and the site sells none. Add shop to defineSite.`
            : `${place} points at "${field.to}", but there is no collection "${field.to}". The site has ${names.join(", ") || "none"}.`,
        );
      break;
    case "account":
      if (!place.endsWith("Id"))
        problems.push(
          `${place} holds the ID of an account. Call it like cookId, and include adds cook.`,
        );
      if (made === "form")
        problems.push(
          `${place} names an account, and nobody types its ID into a form. Remove it, or make the collection with records().`,
        );
      break;
    case "group":
      if (!Object.keys(field.fields).length)
        problems.push(`${place} is a group without fields, so it could hold nothing. Add them.`);
      break;
    case "json":
      if (made === "form")
        problems.push(
          `${place} is for your code, and nobody types JSON into a form. Remove it, or make the collection with records().`,
        );
      break;
    case "slug":
      if (siblings[field.from]?.kind !== "text")
        problems.push(
          `${place} is made from "${field.from}", which isn't a text field beside it. Name one in from.`,
        );
      if (made === "form") problems.push(`${place} is a slug, and a form has no pages. Remove it.`);
      if (field.under !== undefined)
        problems.push(...checkUnder(place, field.under, siblings, made));
      break;
    case "transcript":
      if (field.from !== undefined && siblings[field.from]?.kind !== "file")
        problems.push(
          `${place} is made from "${field.from}", which isn't a file field beside it. Name one in from.`,
        );
      break;
    case "link":
      if (made === "form" || made === null)
        problems.push(
          `${place} is a link, and only staff know the pages of the site to choose from. Use field.text({ format: "url" }).`,
        );
      break;
    case "number": {
      const { decimals } = field;
      const { minimum, maximum } = decimalPlaces;
      if (
        decimals !== undefined &&
        (!Number.isInteger(decimals) || decimals < minimum || decimals > maximum)
      )
        problems.push(
          `${place} has decimals: ${decimals}. Use a whole number from ${minimum} to ${maximum}.`,
        );
      break;
    }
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
    case "select": {
      const twice = findTwice(field.options);
      if (!field.options.length)
        problems.push(`${place} has no options, so nobody could choose one. Add them.`);
      if (twice !== undefined)
        problems.push(`${place} has the option "${twice}" twice. Remove one of them.`);
      break;
    }
    case "amount":
    case "price": {
      const twice = findTwice(field.currencies);
      if (!field.currencies.length)
        problems.push(`${place} has no currencies, so it could hold no amount. Add them.`);
      if (twice !== undefined)
        problems.push(`${place} has the currency "${twice}" twice. Remove one of them.`);
      if (made === "form")
        problems.push(
          `${place} has several currencies, and a form has one input for each field. Use field.money with one currency.`,
        );
      if (field.kind === "amount" && field.default) {
        const [, currency] = field.default.$money;
        if (!field.currencies.includes(currency))
          problems.push(
            `The default of ${place} is in ${currency}, which isn't one of its currencies. The field has ${field.currencies.join(", ")}.`,
          );
      }
      break;
    }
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

/** Whether the field that a slug names in `under` can point at the page above. */
function checkUnder(
  place: string,
  under: string,
  siblings: Fields,
  made: CollectionDefinition["made"] | null,
) {
  if (made !== "content")
    return [`${place} has under, and only content has pages below other pages. Remove it.`];
  const [collection = ""] = place.split(".", 1);
  const above = siblings[under];
  if (above?.kind === "reference" && above.to === collection && above.optional && !above.many)
    return [];
  return [
    `${place} goes under "${under}", which has to point at the page above it. Write ${under}: field.reference({ to: "${collection}", optional: true }) beside it.`,
  ];
}

/**
 * `staff` is for a field of records, and `visitor` for what a person keeps about themselves and for
 * what nobody types into a form. Staff write content and products, and they save a list or a text as
 * a whole.
 */
function checkWhoMay(
  place: string,
  field: FieldDefinition,
  owner: "accounts" | "staff" | "site" | "visitors",
  where: Where | null,
) {
  const staff = "staff" in field ? field.staff : undefined;
  const visitor = "visitor" in field ? field.visitor : undefined;
  const limited = staff === "read" || staff === "hidden";
  if (owner === "accounts")
    return limited
      ? [
          `${place} has staff: "${staff}", and staff change what the site keeps about a person. Remove it. To leave a field to some of them, use changeNeeds.`,
        ]
      : [];
  if (visitor !== undefined && owner !== "visitors")
    return [`${place} has visitor, and only a field of accounts or of a form can. Remove it.`];
  if (visitor !== undefined && where !== null)
    return [
      `${place} has visitor ${where}, and a visitor sends that as a whole. Put the field beside it.`,
    ];
  if (visitor === "read")
    return [
      `${place} has visitor: "read", and nobody sees again what they have sent. Write visitor: "hidden" for a field of your staff.`,
    ];
  if (visitor === "hidden" && hasNoStart(field))
    return [
      `${place} is hidden from the visitor, so nothing is in it when the form is sent. Give it a default, or optional: true.`,
    ];
  if (limited && owner === "staff")
    return [
      `${place} has staff: "${staff}", and only staff write this, so nobody could fill it in. Keep it in a collection made with records().`,
    ];
  return staff === "hidden" && where !== null && where !== "outside a collection"
    ? [
        `${place} is hidden from staff ${where}, and staff save that as a whole, so its value would be lost. Put the field beside it.`,
      ]
    : [];
}

/** Whether it stays empty until somebody fills it in, although it may not be. A box begins unticked. */
const hasNoStart = (field: FieldDefinition) =>
  field.kind !== "boolean" &&
  !isOptional(field) &&
  !("default" in field && field.default !== undefined);

function checkRenamed(
  path: string,
  name: string,
  { renamedFrom }: FieldDefinition,
  siblings: Fields,
) {
  if (renamedFrom === undefined) return [];
  const place = `${path}.${name}`;
  if (!isName(renamedFrom) || renamedFrom === name)
    return [
      `${place} has renamedFrom: "${renamedFrom}", which can't be an earlier name of it. Write the name that it had before.`,
    ];
  const other = Object.entries(siblings).find(
    ([sibling, field]) => sibling !== name && storedName(sibling, field) === renamedFrom,
  );
  return other
    ? [
        `${place} and ${path}.${other[0]} would share the values of "${renamedFrom}". Choose another name for the new one of them.`,
      ]
    : [];
}

function checkLanguagesOf(
  place: string,
  field: FieldDefinition,
  languages: SiteDefinition["languages"],
  made: CollectionDefinition["made"] | null,
  parted: string | null,
) {
  if (isTranslated(field)) {
    if (made !== "content" && made !== "single")
      return [
        `${place} is translated, and only content and single have languages. Remove translated.`,
      ];
    if (parted !== null)
      return [
        `${place} is translated inside ${parted}, and only the whole of that can be. Remove translated here, and set it on ${parted}.`,
      ];
  }
  const defaults = defaultsOf(field);
  if (!defaults) return [];
  const given = Object.keys(defaults);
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

function checkNested(place: string, field: FieldDefinition, where: Where, isOfAccount: boolean) {
  if (field.kind === "slug" || field.kind === "privateLink")
    return [
      `${place} is a ${field.kind}, which doesn't work ${where}. Put it into a collection, beside its lists.`,
    ];
  if (field.kind !== "reference" || (field.whenDeleted ?? "refuse") === "refuse") return [];
  if (isOfAccount && where === "outside a collection")
    return field.whenDeleted === "delete"
      ? [
          `${place} has whenDeleted: "delete", and a person never goes with an entry. Write "refuse" or "clear".`,
        ]
      : [];
  return [
    `${place} has whenDeleted: "${field.whenDeleted}", which doesn't work ${where}. Put the reference into a collection, beside its lists, or leave whenDeleted out.`,
  ];
}
