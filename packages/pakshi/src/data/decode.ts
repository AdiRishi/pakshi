import type { Json, WireDate, WireMoney, WireValue } from "@repo/definition/wire";
import {
  authorError,
  fromMinor,
  type Currency,
  type Money,
  refuseText,
  type RichTextDocument,
  type JsonObject,
  type Value,
  type ValueObject,
  type ImageValue,
  type RichTextValue,
} from "@repo/module/site";

import { currentContext, originOf } from "../calling/context.ts";

/** What `decode` makes of an answer that a contract describes. */
export type Decoded<Wire> = [Json] extends [Wire]
  ? Value
  : Wire extends WireDate
    ? Date
    : Wire extends WireMoney
      ? Money
      : Wire extends { readonly $path: string }
        ? string
        : Wire extends { readonly $image: unknown }
          ? ImageValue
          : Wire extends { readonly $text: unknown }
            ? RichTextValue
            : Wire extends object
              ? { readonly [Key in keyof Wire]: Decoded<Wire[Key]> }
              : Wire;

/** Turns what the Runtime sent into what the site's code reads. */
export function decode(value: Json): Value {
  if (isList(value)) return value.map(decode);
  if (!(value instanceof Object)) return value;
  if (isWireValue(value)) return decodeWireValue(value);
  return decodeObject(value);
}

export function decodeObject(value: JsonObject): ValueObject {
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, decode(inner)]));
}

export const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const isList = (value: Json | undefined): value is readonly Json[] => Array.isArray(value);

export function isWireValue(value: JsonObject | WireValue): value is WireValue {
  const [name, ...others] = Object.keys(value);
  return !others.length && name !== undefined && name.startsWith("$");
}

/** Pakshi's own addresses are paths, and a page or an email needs the whole address. */
const onSite = (path: string) => (path.startsWith("/") ? originOf(currentContext()) + path : path);
const withAddress = <Found extends { readonly url: string }>(found: Found) => ({
  ...found,
  url: onSite(found.url),
});

function decodeWireValue(value: WireValue): Value {
  if ("$path" in value) return onSite(value.$path);
  if ("$date" in value) return new Date(value.$date);
  if ("$money" in value) {
    const [minor, currency] = value.$money;
    // SAFETY: The Runtime only knows the currencies in the site's definition.
    return fromMinor(minor, currency as Currency);
  }
  if ("$image" in value)
    return refuseText(
      withAddress(value.$image),
      "This is a picture. Use .url, or show it with <Image>.",
    );
  if ("$link" in value)
    return refuseText(withAddress(value.$link), "This is a private link. Use .url or .token.");
  if ("$text" in value) {
    const { document, plain } = value.$text;
    // SAFETY: Studio and the Runtime write documents in this form, and decoding only changes the values in it.
    const text = {
      type: "rich-text",
      plain,
      document: decode(document) as RichTextDocument,
    } as const;
    return refuseText(text, "This is formatted text. Use .plain, or show it with <RichText>.");
  }
  if ("$json" in value) return value.$json;
  if ("$transcript" in value) return withAddress(value.$transcript);
  if ("$stored" in value) return withAddress(value.$stored);
  throw authorError("The Runtime answered with a file, which only the site can send.");
}
