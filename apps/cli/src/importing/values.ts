import { type FieldDefinition, type Fields, productsCollection } from "@repo/definition";
import {
  decimalsOf,
  isDay,
  isEmailAddress,
  isTimeOfDay,
  readDecimal,
} from "@repo/definition/values";
import { type Json } from "@repo/definition/wire";
import { momentOf } from "@repo/fields";
import { readHtml } from "@repo/formatted-text";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { referredId } from "./entry-id.ts";

interface Values {
  readonly [name: string]: Json;
}
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** A number of a file as an amount, or `undefined` if the currency has no such amount. */
function readAmount(currency: string, value: Json) {
  const decimals = decimalsOf(currency);
  if (Predicate.isString(value) && /^\d+(?:\.\d+)?$/u.test(value)) {
    const minor = readDecimal(value, decimals)?.units;
    return minor !== undefined && Number.isSafeInteger(minor)
      ? { $money: [minor, currency] }
      : undefined;
  }
  const unit = 10 ** decimals;
  const minor = Predicate.isNumber(value) ? Math.round(value * unit) : -1;
  return minor >= 0 && Number.isSafeInteger(minor) && minor / unit === value
    ? { $money: [minor, currency] }
    : undefined;
}
const readFileName = Schema.decodeUnknownOption(
  Schema.Struct({ file: Schema.String, alt: Schema.optionalKey(Schema.String) }),
  { onExcessProperty: "error" },
);
const readNames = Schema.decodeUnknownOption(Schema.Array(Schema.String));
const readList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

export type FileField = Extract<FieldDefinition, { readonly kind: "image" | "file" }>;
const picture: FileField = { kind: "image" };

/** A name in a reference, and the entry that it stands for. */
export interface NamedReference {
  readonly to: string;
  readonly id: string;
  readonly name: string;
  readonly path: string;
}

export interface Conversion {
  /** What the IDs of this site are made with. */
  readonly key: string;
  /** The IDs of the shop's products by their slugs. */
  readonly products: ReadonlyMap<string, string>;
  readonly timeZone: string;
  /** Whether a person can be named by their email address. Only records take that. */
  readonly namesPeople: boolean;
  /** The ID of a file beside the entry, for the field that names it. `null` if it can't be used. */
  readonly idOf: (file: string, field: FileField, report: (why: string) => void) => string | null;
  /** `path` is a place in the entry, such as "sections.2.title". */
  readonly report: (path: string, mistake: string) => void;
  readonly refer: (reference: NamedReference) => void;
}

/** A page writes a space in the name of a picture as `%20`. */
function fileIn(source: string) {
  try {
    return decodeURI(source);
  } catch {
    return source;
  }
}

/** A time such as "2019-05-04T09:30". Without an offset it is what a clock on the site shows. */
export function readTime(text: string, timeZone: string) {
  const written = text.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/u.test(written)) {
    const moment = Date.parse(written);
    return Number.isNaN(moment) ? undefined : moment;
  }
  return momentOf(/^\d{4}-\d{2}-\d{2}$/u.test(written) ? `${written}T00:00` : written, timeZone);
}

/** Turns the values of a file into what the Runtime takes, and reports everything that is wrong. */
export function convertFields(
  fields: Fields,
  values: Values,
  conversion: Conversion,
  around = "",
): Values {
  const converted = Object.entries(values).flatMap(([name, value]): [string, Json][] => {
    const path = around + name;
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (!field) {
      conversion.report(path, `isn't a field. There are ${Object.keys(fields).join(", ")}.`);
      return [];
    }
    const wire = value === null ? null : convertValue(field, value, path, conversion);
    return wire === undefined ? [] : [[name, wire]];
  });
  return Object.fromEntries(converted);
}

/** `undefined` if the value is wrong. Then it has been reported. */
function convertValue(
  field: FieldDefinition,
  value: Json,
  path: string,
  conversion: Conversion,
): Json | undefined {
  const { key, products, timeZone, idOf, report, refer } = conversion;
  const needs = (what: string) => {
    report(path, `needs ${what}.`);
    return undefined;
  };
  const pointAt = (to: string) => (name: string) => {
    // Nobody finds the ID of a product in a spreadsheet, and its slug stands in its address.
    const product = to === productsCollection ? products.get(name) : undefined;
    const id = product ?? referredId(key, to, name);
    refer({ to, id, name, path });
    return id;
  };
  const items = (convertItem: (item: Json, path: string) => Json | undefined) => {
    const list = Option.getOrUndefined(readList(value));
    if (!list) return needs("a list");
    return list.flatMap((item, index) => convertItem(item, `${path}.${index + 1}`) ?? []);
  };

  switch (field.kind) {
    case "text":
    case "slug":
      return Predicate.isString(value) ? value : needs("a text");
    case "link":
      return Predicate.isString(value)
        ? value
        : needs('an address, such as "/visit" or "https://example.com"');
    case "number":
      return Predicate.isNumber(value) ? value : needs("a number");
    case "boolean":
      return Predicate.isBoolean(value) ? value : needs("true or false");
    case "date":
      return Predicate.isString(value) && isDay(value)
        ? value
        : needs('a day, such as "2019-05-04"');
    case "time":
      return Predicate.isString(value) && isTimeOfDay(value)
        ? value
        : needs('a time of day, such as "18:30"');
    case "datetime": {
      const time = Predicate.isString(value) ? readTime(value, timeZone) : undefined;
      return time === undefined
        ? needs('a time, such as "2019-05-04T09:30"')
        : { $date: new Date(time).toISOString() };
    }
    case "money":
      return (
        readAmount(field.currency, value) ??
        needs(`an amount in ${field.currency} such as 25 or "96.00"`)
      );
    case "amount": {
      const written = Object.entries(Option.getOrUndefined(readObject(value)) ?? {});
      const [one] = written;
      const isKnown = one && written.length === 1 && field.currencies.includes(one[0]);
      return (
        (isKnown ? readAmount(...one) : undefined) ??
        needs(
          `an amount under one of ${field.currencies.join(" and ")}, such as { "${field.currencies[0] ?? ""}": 25 }, or 25 ${field.currencies[0] ?? ""} in a spreadsheet`,
        )
      );
    }
    case "price": {
      const written = Option.getOrUndefined(readObject(value)) ?? {};
      const amounts = field.currencies.flatMap((currency) => {
        const amount = readAmount(currency, written[currency] ?? null);
        return amount ? [[currency, amount] as const] : [];
      });
      const isWhole =
        amounts.length === field.currencies.length &&
        Object.keys(written).length === amounts.length;
      return isWhole
        ? Object.fromEntries(amounts)
        : needs(
            `an amount for each of ${field.currencies.join(" and ")}, such as { ${field.currencies
              .map((currency) => `"${currency}": 25`)
              .join(", ")} }, or ${field.currencies
              .map((currency) => `25 ${currency}`)
              .join(", ")} in a spreadsheet`,
          );
    }
    case "select": {
      const chosen = Option.getOrUndefined(readNames(field.many ? value : [value]));
      if (!chosen) return needs(field.many ? "a list of options" : "one of the options");
      return field.many ? chosen : value;
    }
    case "reference": {
      const names = Option.getOrUndefined(readNames(field.many ? value : [value]));
      if (!names)
        return needs(
          field.many
            ? `a list of names of files in ${field.to}`
            : `the name of a file in ${field.to}`,
        );
      const ids = names.map(pointAt(field.to));
      return field.many ? ids : ids[0];
    }
    case "image":
    case "file": {
      const named = Option.getOrUndefined(readFileName(value));
      if (!named)
        return needs(
          field.kind === "image"
            ? '{ "file": "photo.jpg", "alt": "What it shows" }'
            : '{ "file": "menu.pdf" }',
        );
      const id = idOf(named.file, field, (why) => report(path, why));
      if (id === null) return undefined;
      return field.kind === "image"
        ? { $image: { id, alt: named.alt ?? "" } }
        : { $stored: { id } };
    }
    case "richText": {
      if (!Predicate.isString(value)) return needs("HTML as a text");
      const document = readHtml(value, {
        pictureOf: (source, alt) => {
          const id = idOf(fileIn(source), picture, (why) => report(path, why));
          return id === null ? null : { $image: { id, alt } };
        },
        report: (mistake) => report(path, mistake),
      });
      return { $text: { document } };
    }
    case "group": {
      const values = Option.getOrUndefined(readObject(value));
      return values
        ? convertFields(field.fields, values, conversion, `${path}.`)
        : needs(`an object with ${Object.keys(field.fields).join(", ")}`);
    }
    case "address":
      return Option.isSome(readObject(value))
        ? value
        : needs(
            'an address, such as { "line1": "12 MG Road", "city": "Bengaluru", "country": "IN" }',
          );
    case "json":
      return { $json: value };
    case "list":
      return items((item, place) => {
        const values = Option.getOrUndefined(readObject(item));
        if (values) return convertFields(field.fields, values, conversion, `${place}.`);
        report(place, `needs an object with ${Object.keys(field.fields).join(", ")}.`);
        return undefined;
      });
    case "blocks":
      return items((item, place) => {
        const { type, ...values } = Option.getOrElse(readObject(item), (): Values => ({}));
        const known =
          Predicate.isString(type) && Object.hasOwn(field.types, type)
            ? field.types[type]
            : undefined;
        if (known && type !== undefined)
          return { ...convertFields(known, values, conversion, `${place}.`), type };
        report(place, `needs a "type": ${Object.keys(field.types).join(", ")}.`);
        return undefined;
      });
    case "account":
      if (!conversion.namesPeople) {
        report(path, "names a person, whom staff choose in Studio. Leave it out.");
        return undefined;
      }
      return Predicate.isString(value) && isEmailAddress(value.trim())
        ? value.trim().toLowerCase()
        : needs('the email address of a person, such as "asha@example.com"');
    case "transcript":
      report(path, "can't be imported. Staff upload subtitles in Studio.");
      return undefined;
    case "privateLink":
      report(path, "is made by Pakshi. Leave it out.");
      return undefined;
  }
}
