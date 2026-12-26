import { type FieldDefinition, hasOneText, isMinorUnits, readPlain } from "@repo/definition";
import { WireDate } from "@repo/definition/schema";
import { wireDate, wireMoney, type Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { isSupportedCountry, parsePhoneNumberFromString } from "libphonenumber-js/min";

import { partsOfAddress } from "../address.ts";
import type { StoredValue } from "./values.ts";

/** A value that fits in a column. */
export type Scalar = string | number;

const readMoney = Schema.decodeUnknownOption(
  Schema.Struct({
    $money: Schema.Tuple([Schema.Finite.check(Schema.makeFilter(isMinorUnits)), Schema.String]),
  }),
);
const readDate = Schema.decodeUnknownOption(WireDate);

/** An amount of the wire in one of these currencies, as it is stored beside its currency. */
export function toAmount(currencies: readonly string[], value: Json) {
  const [minor, currency] = Option.getOrUndefined(readMoney(value))?.$money ?? [];
  return minor !== undefined && currency !== undefined && currencies.includes(currency)
    ? ([minor, currency] as const)
    : undefined;
}

/** A stored text. Anything else is empty, because an old release may have saved it. */
export const textOf = (value: Json | undefined) => (Predicate.isString(value) ? value : "");

/** Only an explicit region, such as GB in en-GB, tells us where a local number belongs. */
export function phoneNumber(text: string, language: string) {
  const region = new Intl.Locale(language).region;
  const number = parsePhoneNumberFromString(text, {
    extract: false,
    ...(region && isSupportedCountry(region) && { defaultCountry: region }),
  });
  return number?.isPossible() && !number.ext ? number.number : text;
}

/** Turns one value of the wire into what is stored, or gives `undefined` if it doesn't fit. */
export function toScalar(
  field: FieldDefinition,
  value: Json,
  language: string,
): Scalar | undefined {
  switch (field.kind) {
    case "money": {
      const [minorUnits, currency] = Option.getOrUndefined(readMoney(value))?.$money ?? [];
      return currency === field.currency ? minorUnits : undefined;
    }
    case "datetime": {
      const time = Date.parse(Option.getOrUndefined(readDate(value))?.$date ?? "");
      return Number.isNaN(time) ? undefined : time;
    }
    default: {
      if (field.kind === "text" && field.format === "phone" && Predicate.isString(value))
        return phoneNumber(value, language);
      const plain = readPlain(field, value);
      return Predicate.isBoolean(plain) ? Number(plain) : plain;
    }
  }
}

/** The way back, for a value that `toScalar` made. */
export function fromScalar(field: FieldDefinition, value: Json): Json {
  switch (field.kind) {
    case "boolean":
      return value === 1;
    case "money":
      return wireMoney(Number(value), field.currency);
    case "datetime":
      return wireDate(new Date(Number(value)));
    default:
      return value;
  }
}

/** How to write a value of this field, for a sentence that says it was wrong. */
export function describeValue(field: FieldDefinition): string {
  switch (field.kind) {
    case "number":
      return "a number";
    case "boolean":
      return "true or false";
    case "money":
      return `an amount in ${field.currency}, as in money(25, "${field.currency}")`;
    case "amount":
      return `an amount in ${field.currencies.join(" or ")}, as in money(25, "${field.currencies[0] ?? ""}")`;
    case "price":
      return `an amount for each of ${field.currencies.join(" and ")}, as in { ${field.currencies
        .map((currency) => `${currency}: money(25, "${currency}")`)
        .join(", ")} }`;
    case "datetime":
      return "a Date";
    case "date":
      return 'a day, as in "2027-02-14"';
    case "time":
      return 'a time of day, as in "18:30"';
    case "reference":
      return `an ID from ${field.to}`;
    case "account":
      return "the ID of an account";
    case "image":
    case "file":
      return "a file";
    case "transcript":
      return "a subtitle file";
    case "richText":
      return "formatted text";
    case "link":
      return 'a web address, as in "https://example.com", or the url of an entry';
    case "list":
    case "blocks":
      return "a list";
    case "group":
      return `an object with ${Object.keys(field.fields).join(", ")}`;
    case "address":
      return `an address, as in { line1: "12 MG Road", city: "Bengaluru", postcode: "560001", country: "IN" }. Its parts are ${partsOfAddress.join(", ")}`;
    default:
      return "a text";
  }
}

/** What an entry has that was saved without this field, or before the field was there. */
export function fallbackOf(field: FieldDefinition): StoredValue | undefined {
  switch (field.kind) {
    case "boolean":
      return Number(field.default ?? false);
    // Whoever reads one language has asked `fieldIn` for its text.
    case "text":
      return field.default instanceof Object ? Object.values(field.default)[0] : field.default;
    case "richText": {
      const { default: start } = field;
      const text = start && (hasOneText(start) ? start : Object.values(start)[0]);
      return text && [text.$text.document, text.$text.plain];
    }
    case "number":
    case "date":
    case "time":
      return field.default;
    case "money":
      return field.default?.$money[0];
    case "amount":
      return field.default && [...field.default.$money];
    case "select":
      return field.default ?? (field.many ? [] : undefined);
    case "reference":
      return field.many ? [] : undefined;
    case "list":
    case "blocks":
      return [];
    // What is missing in it is asked for by itself.
    case "group":
      return [{}];
    default:
      return undefined;
  }
}

/** Whether it holds a list of IDs or options, which is kept as JSON. */
export const holdsMany = (field: FieldDefinition) =>
  (field.kind === "select" || field.kind === "reference") && field.many === true;

/** Fields without `optional` in their options can never be empty. */
export const isOptional = (field: FieldDefinition) =>
  "optional" in field && field.optional === true;

/** Whether somebody has to give a value. Pakshi makes slugs and private links itself. */
export function needsValue(field: FieldDefinition) {
  if (isOptional(field) || field.kind === "privateLink" || field.kind === "slug") return false;
  return isNothing(fallbackOf(field) ?? null);
}

/** An empty list stands in for a missing one when somebody reads it, and is still nothing. */
export const isNothing = (value: Json) =>
  value === null || (Array.isArray(value) && value.length === 0);

/** The same about a stored value, as SQL. A text may read "[]" and is something. */
export function isNothingInSql(field: FieldDefinition, value: string) {
  if (field.kind === "list" || field.kind === "blocks" || holdsMany(field))
    return `coalesce(${value}, '[]') = '[]'`;
  if (field.kind !== "price") return `${value} IS NULL`;
  // An amount in a currency that the field no longer has is as if it weren't there.
  const currencies = field.currencies.map((currency) => `'${currency}'`).join(", ");
  return `NOT EXISTS (SELECT 1 FROM json_each(coalesce(${value}, '[]')) WHERE value ->> 0 IN (${currencies}))`;
}

/** What a developer can do about a field that is required while something has no value for it. */
export const adviceForMissing = ({ kind }: FieldDefinition) =>
  ["text", "richText", "number", "money", "amount", "date", "time", "select"].includes(kind)
    ? "Give it a default, or make it optional: true."
    : "Make it optional: true, at least until everything has one.";
