import type { FieldDefinition, Fields } from "@repo/definition";
import { wireMoney, type Json, type WireMoney } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { keyOf } from "./stored/keys.ts";
import type { Stored, StoredValue } from "./stored/values.ts";

const readAmounts = Schema.decodeUnknownOption(
  Schema.Tuple([Schema.Record(Schema.String, Schema.Int)]),
);

/**
 * Whether the value of this field is money, which some of the staff may not see. Every kind has its
 * answer here, so that one which is added doesn't compile until somebody has given it. Ask
 * `holdsMoney` for a field that can have others inside.
 */
export function isMoney({ kind }: FieldDefinition): boolean {
  switch (kind) {
    case "money":
    case "amount":
    case "price":
      return true;
    case "text":
    case "slug":
    case "richText":
    case "number":
    case "boolean":
    case "date":
    case "datetime":
    case "time":
    case "select":
    case "image":
    case "file":
    case "transcript":
    case "reference":
    case "account":
    case "privateLink":
    case "link":
    case "list":
    case "blocks":
    case "group":
    case "address":
    case "json":
      return false;
  }
}

/** The fields of a group, of a list's items, of each kind of section, or of each block in a text. */
export function fieldsWithin(field: FieldDefinition): readonly Fields[] {
  switch (field.kind) {
    case "list":
    case "group":
      return [field.fields];
    case "blocks":
      return Object.values(field.types);
    case "richText":
      return Object.values(field.blocks ?? {});
    default:
      return [];
  }
}

/** Whether it is money, or has money somewhere inside, such as a list of sizes with a price each. */
export const holdsMoney = (field: FieldDefinition): boolean =>
  isMoney(field) || fieldsWithin(field).some((fields) => Object.values(fields).some(holdsMoney));

/** The same field with other fields inside, for each of what `fieldsWithin` gives. */
export function changeWithin(
  field: FieldDefinition,
  change: (fields: Fields, type?: string) => Fields,
): FieldDefinition {
  const each = (inside: { readonly [name: string]: Fields }) =>
    Object.fromEntries(
      Object.entries(inside).map(([type, fields]) => [type, change(fields, type)]),
    );
  switch (field.kind) {
    case "list":
    case "group":
      return { ...field, fields: change(field.fields) };
    case "blocks":
      return { ...field, types: each(field.types) };
    case "richText":
      return field.blocks ? { ...field, blocks: each(field.blocks) } : field;
    default:
      return field;
  }
}

/** The same fields without the money in them, at any depth, for whoever may not see amounts. */
export const withoutMoney = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) =>
      isMoney(field) ? [] : [[name, changeWithin(field, withoutMoney)]],
    ),
  );

/**
 * The amounts in the stored value of a field that is money: one, or one for each currency of a price,
 * in the order of the field. A price keeps what it had in a currency that the site has dropped
 * since, and that amount is as if it weren't there.
 */
export function amountsOf(field: FieldDefinition, value: Json): readonly WireMoney[] {
  switch (field.kind) {
    case "money":
      return Predicate.isNumber(value) ? [wireMoney(value, field.currency)] : [];
    case "amount": {
      const [minor, currency] = Array.isArray(value) ? value : [];
      return Predicate.isNumber(minor) && Predicate.isString(currency)
        ? [wireMoney(minor, currency)]
        : [];
    }
    case "price": {
      const amounts = keptAmounts(value);
      return field.currencies.flatMap(
        (currency) => amounts.find(({ $money }) => $money[1] === currency) ?? [],
      );
    }
    default:
      return [];
  }
}

/** Every amount in the stored value of a price, also one in a currency that the site has dropped. */
export const keptAmounts = (value: Json): readonly WireMoney[] =>
  Object.entries(Option.getOrUndefined(readAmounts(value))?.[0] ?? {}).map(([currency, minor]) =>
    wireMoney(minor, currency),
  );

/** The prices without the amounts in currencies that their fields no longer have. */
export const withoutDropped = (fields: Fields, stored: Stored): Stored =>
  Object.fromEntries(
    Object.entries(stored).map(([key, value]) => {
      const field = Object.entries(fields).find(([name, one]) => keyOf(name, one) === key)?.[1];
      return [
        key,
        field?.kind === "price" && value !== null ? storedPrice(amountsOf(field, value)) : value,
      ];
    }),
  );

/** One object so SQLite can index a currency, inside a list so json_patch replaces it. */
export const storedPrice = (amounts: readonly WireMoney[]): StoredValue => [
  Object.fromEntries(amounts.map(({ $money: [minor, currency] }) => [currency, minor])),
];
