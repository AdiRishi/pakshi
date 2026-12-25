import type { Json, WireValue } from "@repo/definition";

import { fromMinor, type Currency } from "./money.ts";
import { refuseText } from "./refuse-text.ts";
import type { RichTextDocument } from "./rich-text.ts";
import type { JsonObject, Value } from "./value.ts";

/** Turns what the Runtime sent into what the site's code reads. */
export function decode(value: Json): Value {
  if (isList(value)) return value.map(decode);
  if (!(value instanceof Object)) return value;
  if (isWireValue(value)) return decodeWireValue(value);
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, decode(inner)]));
}

const isList = (value: Json): value is readonly Json[] => Array.isArray(value);

function isWireValue(value: JsonObject | WireValue): value is WireValue {
  const [name, ...others] = Object.keys(value);
  return !others.length && name !== undefined && name.startsWith("$");
}

function decodeWireValue(value: WireValue): Value {
  if ("$date" in value) return new Date(value.$date);
  if ("$money" in value) {
    const [minor, currency] = value.$money;
    // SAFETY: The Runtime only knows the currencies in the site's definition.
    return fromMinor(minor, currency as Currency);
  }
  if ("$image" in value)
    return refuseText(value.$image, "This is a picture. Use .url, or show it with <Image>.");
  if ("$link" in value)
    return refuseText(value.$link, "This is a private link. Use .url or .token.");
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
  if ("$transcript" in value) return value.$transcript;
  if ("$stored" in value) return value.$stored;
  throw new Error("The Runtime answered with a file, which only the site can send.");
}
