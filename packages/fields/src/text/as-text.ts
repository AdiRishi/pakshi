import { type FieldDefinition } from "@repo/definition";
import { readerOf } from "@repo/definition/texts";
import {
  dayText,
  decimalsOf,
  moneyText,
  momentText,
  timeOfDayText,
  type Clock,
} from "@repo/definition/values";
import { type Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { textOf } from "../stored/scalars.ts";
import type { Stored } from "../stored/values.ts";
import { forVisitors } from "../texts/index.ts";
import { clockTimeOf } from "./clock-time.ts";

const readRows = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

interface Reading {
  readonly timeZone: string;
  /** What an ID stands for: the title of an entry, or the name of a file. */
  readonly nameOf: (id: string) => string | undefined;
  /** Whose words to use, for somebody who reads it. Without it, every spreadsheet can read it. */
  readonly locale?: string;
}

/** An amount as every spreadsheet reads it: "25.00 GBP". */
const plainAmount = (minor: number, currency: string) =>
  `${(minor / 10 ** decimalsOf(currency)).toFixed(decimalsOf(currency))} ${currency}`;

const readPrice = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Int));
const readAmount = Schema.decodeUnknownOption(Schema.Tuple([Schema.Int, Schema.String]));
/** The amounts of a price, or the one of an amount that is kept with its currency. */
function amountsIn(value: Json): readonly (readonly [currency: string, minor: number])[] {
  const [minor, currency] = Option.getOrUndefined(readAmount(value)) ?? [];
  if (minor !== undefined && currency !== undefined) return [[currency, minor]];
  return Object.entries(Option.getOrElse(readPrice(value), () => ({})));
}

/** A stored value as people write it, for titles, emails and spreadsheets. */
export function asText(field: FieldDefinition, value: Json, reading: Reading): string {
  if (value === null) return "";
  const { timeZone, nameOf, locale } = reading;
  if (locale !== undefined) {
    const words = inWords(field, value, { locale, timeZone });
    if (words !== undefined) return words;
  }
  const list = Option.getOrElse(readList(value), () => [value]);
  switch (field.kind) {
    case "boolean":
      return value === 1 ? "Yes" : "No";
    case "money":
      return plainAmount(Number(value), field.currency);
    case "amount":
      return amountsIn(value)
        .map(([currency, minor]) => plainAmount(minor, currency))
        .join("");
    case "price":
      return amountsIn(value)
        .map(([currency, minor]) => plainAmount(minor, currency))
        .join(", ");
    case "datetime":
      // Every spreadsheet reads this as a time.
      return clockTimeOf(Number(value), timeZone).replace("T", " ");
    case "select":
      return list.map(textOf).join(", ");
    case "reference":
    case "account":
    case "file":
      return list.map((id) => nameOf(textOf(id)) ?? "").join(", ");
    // Both are kept as a list that starts with the file.
    case "image":
    case "transcript":
      return nameOf(textOf(list[0])) ?? "";
    case "richText":
      return textOf(list[1]);
    case "list":
      return Option.getOrElse(readRows(value), () => [])
        .map((item) =>
          Object.entries(field.fields)
            .map(([name, inside]) => asText(inside, storedOr(name, inside, item), reading))
            .filter(Boolean)
            .join(": "),
        )
        .join("\n");
    case "blocks":
    case "privateLink":
      return "";
    default:
      return Predicate.isNumber(value) ? String(value) : textOf(value);
  }
}

/** What reads differently in each language. Studio writes these values the same way. */
function inWords(field: FieldDefinition, value: Json, clock: Clock) {
  const { locale } = clock;
  switch (field.kind) {
    case "boolean":
      return forVisitors.in(readerOf(locale, {}))(value === 1 ? "yes" : "no");
    case "number":
      return Number(value).toLocaleString(locale);
    case "money":
      return moneyText(Number(value), field.currency, locale);
    case "amount":
    case "price":
      return amountsIn(value)
        .map(([currency, minor]) => moneyText(minor, currency, locale))
        .join(", ");
    case "date":
      return dayText(textOf(value), locale);
    case "time":
      return timeOfDayText(textOf(value), locale);
    case "datetime":
      return momentText(Number(value), clock);
    default:
      return undefined;
  }
}

/** The value of one field in stored values, as text. */
export const textIn = (name: string, field: FieldDefinition, stored: Stored, reading: Reading) =>
  asText(field, stored[keyOf(name, field)] ?? storedOr(name, field, stored), reading);
