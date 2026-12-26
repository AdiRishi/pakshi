import type { Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Values as they cross between the site and the Runtime, by the name of their field. */
export type Values = { readonly [field: string]: Json };

/**
 * One value as it is stored. It is never an object by itself, because SQLite's `json_patch` would mix
 * the old one with the new one, and what somebody took out would come back. What has parts is a list:
 * a picture is `[id, alt]`, a formatted text `[document, words]`, a transcript `[file, lines, words]`
 * and a price holds `[currency, amount]` for each of its currencies. A group is a list with one item,
 * and an address and a JSON value are the one thing in theirs.
 */
export const StoredValue = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Finite,
  Schema.String,
  Schema.Array(Schema.Json),
]);
export type StoredValue = typeof StoredValue.Type;

/** Values as they are stored, by their key. */
export const Stored = Schema.Record(Schema.String, StoredValue);
export type Stored = typeof Stored.Type;

const read = Schema.decodeUnknownOption(Stored);
/** The values of an item or a block. They are inside a list, where the type can't see them. */
export const storedInside = (item: Json): Stored => Option.getOrElse(read(item), () => ({}));
