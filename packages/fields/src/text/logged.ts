import { type FieldDefinition, type Fields, labelOf } from "@repo/definition";
import { wireDate } from "@repo/definition/wire";
import type { LoggedValue, Thing } from "@repo/module/runtime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { amountsOf, holdsMoney } from "../money.ts";
import { storedOr } from "../stored/decode.ts";
import { keyOf } from "../stored/keys.ts";
import { Stored } from "../stored/values.ts";
import { asText } from "./as-text.ts";

type Reading = Parameters<typeof asText>[2];
interface Place {
  /** In front of the name of each field. */
  readonly path: string;
  /** What they belong to, such as a language or an item of a list. */
  readonly of: string;
}

const readRows = Schema.decodeUnknownOption(Schema.Array(Stored));
const rowsOf = (value: Stored[string]) => Option.getOrElse(readRows(value), () => []);

/**
 * Values of the site's own fields for the activity log. An amount stays one, also in a list, so that
 * the log can hide it. So a list with amounts gives a field for each value of each item.
 */
export function loggedFields(
  fields: Fields,
  stored: Stored,
  reading: Reading,
  { path, of }: Place = { path: "", of: "" },
): Thing["fields"] {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      if (field.kind === "privateLink") return [];
      const value = stored[keyOf(name, field)] ?? storedOr(name, field, stored);
      const label = labelOf(name, field);
      const key = path + name;
      // One line for each currency, so that each is an amount of its own.
      if (field.kind === "price")
        return amountsOf(field, value).map((amount) => [
          `${key}.${amount.$money[1]}`,
          { label: `${label} (${amount.$money[1]})`, value: amount, ...(of && { of }) },
        ]);
      if (field.kind === "group")
        return Object.entries(
          loggedFields(field.fields, rowsOf(value)[0] ?? {}, reading, {
            path: `${key}.`,
            of: label,
          }),
        );
      if (field.kind === "list" && holdsMoney(field))
        return rowsOf(value).flatMap((item, index) => {
          const place = {
            path: `${key}.${Predicate.isString(item["id"]) ? item["id"] : index}.`,
            of: nameOfItem(field.fields, item, reading) || `${label} ${index + 1}`,
          };
          return Object.entries(loggedFields(field.fields, item, reading, place));
        });
      return [[key, { label, value: loggedValue(field, value, reading), ...(of && { of }) }]];
    }),
  );
}

function loggedValue(field: FieldDefinition, value: Stored[string], reading: Reading): LoggedValue {
  if (value === null) return null;
  switch (field.kind) {
    case "money":
    case "amount":
      return amountsOf(field, value)[0] ?? null;
    case "number":
      return Number(value);
    case "boolean":
      return value === 1;
    case "datetime":
      return wireDate(new Date(Number(value)));
    case "blocks":
      return rowsOf(value).length;
    default:
      return asText(field, value, reading) || null;
  }
}

/** Its first value that says something, such as "Size: S". */
const nameOfItem = (fields: Fields, item: Stored, reading: Reading) =>
  Object.entries(fields)
    .filter(([, field]) => !holdsMoney(field))
    .map(([name, field]) =>
      asText(field, item[keyOf(name, field)] ?? storedOr(name, field, item), reading),
    )
    .find(Boolean);
