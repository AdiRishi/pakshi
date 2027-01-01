import { addressLines } from "@repo/addresses/world";
import { type FieldDefinition, labelOf } from "@repo/definition";
import { readerOf } from "@repo/definition/texts";
import { momentOf } from "@repo/definition/time";
import { dayText, momentText, timeOfDayText, type Clock } from "@repo/definition/time";
import { clockTimeOf } from "@repo/definition/time";
import { decimalsOf, moneyText } from "@repo/definition/values";
import { linkedPage, type Json, type WireMoney } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { readAddress } from "../address.ts";
import { amountsOf } from "../money.ts";
import { storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { textOf } from "../stored/scalars.ts";
import { Stored, type StoredValue } from "../stored/values.ts";
import { forVisitors } from "../texts/index.ts";
import { linkedFile } from "./rich-text.ts";

const readRows = Schema.decodeUnknownOption(Schema.Array(Stored));
const readList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

interface Reading {
  readonly timeZone: string;
  /** What an ID stands for: the title of an entry, or the name of a file. */
  readonly nameOf: (id: string, collection?: string) => string | undefined;
  /** Whose words to use, for somebody who reads it. Without it, every spreadsheet can read it. */
  readonly locale?: string;
}

/** An amount as every spreadsheet reads it: "25.00 GBP". */
const plainAmount = ({ $money: [minor, currency] }: WireMoney) =>
  `${(minor / 10 ** decimalsOf(currency)).toFixed(decimalsOf(currency))} ${currency}`;

/** A stored value as people write it, for titles, emails and spreadsheets. */
export function asText(field: FieldDefinition, value: StoredValue, reading: Reading): string {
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
    case "amount":
    case "price":
      return amountsOf(field, value).map(plainAmount).join(", ");
    case "datetime": {
      const time = Number(value);
      const local = clockTimeOf(time, timeZone);
      // A repeated minute or a more precise instant needs an offset to survive reimport.
      return momentOf(local, timeZone) === time
        ? local.replace("T", " ")
        : new Date(time).toISOString();
    }
    case "select":
      return list.map(textOf).join(", ");
    case "reference":
      return list.flatMap((id) => nameOf(textOf(id), field.to) ?? []).join(", ");
    case "account":
    case "file":
      return list.map((id) => nameOf(textOf(id)) ?? "").join(", ");
    // Both are kept as a list that starts with the file.
    case "image":
    case "transcript":
      return nameOf(textOf(list[0])) ?? "";
    case "richText":
      return textOf(list[1]);
    case "link": {
      const link = textOf(value);
      const named = linkedPage(link) ?? linkedFile(link);
      return named ? (nameOf(named.id) ?? "") : link;
    }
    case "list":
      return Option.getOrElse(readRows(value), () => [])
        .map((item) =>
          Object.entries(field.fields)
            .map(([name, inside]) => asText(inside, storedOr(name, inside, item), reading))
            .filter(Boolean)
            .join(": "),
        )
        .join("\n");
    case "group":
      return Option.getOrElse(readRows(value), () => [])
        .flatMap((group) =>
          Object.entries(field.fields).flatMap(([name, inside]) => {
            const text = asText(inside, storedOr(name, inside, group), reading);
            return text ? [`${labelOf(name, inside)}: ${text}`] : [];
          }),
        )
        .join(", ");
    case "address": {
      const address = readAddress(value);
      return address ? addressLines(address, locale ?? "en").join(", ") : "";
    }
    case "json":
      return JSON.stringify(list[0] ?? null);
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
    case "amount":
    case "price":
      return amountsOf(field, value)
        .map(({ $money: [minor, currency] }) => moneyText(minor, currency, locale))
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
