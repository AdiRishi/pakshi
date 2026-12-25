import { decimalsOf, type FieldDefinition, type Json } from "@repo/definition";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { keyOf } from "../schema/layout.ts";
import { storedOr } from "./decode.ts";
import type { Stored } from "./encode.ts";
import { textOf } from "./scalars.ts";

const readRows = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

interface Names {
  readonly timeZone: string;
  /** What an ID stands for: the title of an entry, or the name of a file. */
  readonly nameOf: (id: string) => string | undefined;
}

/** A stored value as people write it, for titles, emails and spreadsheets. */
export function asText(field: FieldDefinition, value: Json, names: Names): string {
  if (value === null) return "";
  const { timeZone, nameOf } = names;
  const list = Option.getOrElse(readList(value), () => [value]);
  switch (field.kind) {
    case "boolean":
      return value === 1 ? "Yes" : "No";
    case "money":
      return `${(Number(value) / 10 ** decimalsOf(field.currency)).toFixed(decimalsOf(field.currency))} ${field.currency}`;
    case "datetime":
      return clockTime(Number(value), timeZone);
    case "select":
      return list.map(textOf).join(", ");
    case "reference":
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
            .map(([name, inside]) => asText(inside, storedOr(name, inside, item), names))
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

/** Such as "2027-02-14 09:00", which every spreadsheet reads as a time. */
const clockTime = (time: number, timeZone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" }).format(
    time,
  );

/** The value of one field in stored values, as text. */
export const textIn = (name: string, field: FieldDefinition, stored: Stored, names: Names) =>
  asText(field, stored[keyOf(name, field)] ?? storedOr(name, field, stored), names);
