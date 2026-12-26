import type { FieldDefinition, Fields } from "@repo/definition";
import { wireMoney, type Json, type StoredFile, type StoredImage } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { changeParts, partsIn } from "../text/rich-text.ts";
import { keyOf } from "./keys.ts";
import { fallbackOf, fromAmount, fromScalar, isOptional, textOf } from "./scalars.ts";
import type { Stored, Values } from "./values.ts";

const orNothing = <A>(schema: Schema.Codec<A, unknown>) => {
  const decode = Schema.decodeUnknownOption(schema);
  return (value: Json) => Option.getOrUndefined(decode(value));
};
const readImage = orNothing(Schema.Tuple([Schema.String, Schema.String]));
export const readText = orNothing(Schema.Tuple([Schema.Json, Schema.String]));
const readLines = Schema.Array(
  Schema.Struct({ at: Schema.Finite, end: Schema.Finite, text: Schema.String }),
);
export const readTranscript = orNothing(Schema.Tuple([Schema.String, readLines, Schema.String]));
export const readItems = orNothing(Schema.Array(Schema.JsonObject));
export const readAmounts = orNothing(Schema.Record(Schema.String, Schema.Int));

export type FoundFile = StoredFile & Pick<StoredImage, "width" | "height">;

export interface FileUse {
  readonly id: string;
  readonly private: boolean;
}

/** The value of a field, or what stands in for it in an entry that was saved without it. */
export const storedOr = (name: string, field: FieldDefinition, stored: Stored): Json =>
  stored[keyOf(name, field)] ?? (isOptional(field) ? null : (fallbackOf(field) ?? null));

/** The files that these values name. */
export function filesIn(fields: Fields, stored: Stored, isPrivate = false): readonly FileUse[] {
  return Object.entries(fields).flatMap(([name, field]): readonly FileUse[] => {
    const value = stored[keyOf(name, field)] ?? null;
    if (value === null) return [];
    const hidden = isPrivate || ("private" in field && field.private === true);
    const inItems = () =>
      itemsIn(field, value).flatMap((item) => filesIn(item.fields, item.values, hidden));
    switch (field.kind) {
      case "file":
        return [{ id: textOf(value), private: hidden }];
      case "image":
        return [{ id: readImage(value)?.[0] ?? "", private: hidden }];
      case "transcript":
        return [{ id: readTranscript(value)?.[0] ?? "", private: hidden }];
      case "richText":
        return [
          ...partsIn(documentIn(value)).flatMap((part) => {
            const id = part.type === "image" && readImage(part.attrs.image)?.[0];
            return id ? [{ id, private: hidden }] : [];
          }),
          ...inItems(),
        ];
      default:
        return inItems();
    }
  });
}

const documentIn = (value: Json) => readText(value)?.[0] ?? null;

export const insideOf = (
  field: Extract<FieldDefinition, { kind: "list" | "blocks" }>,
  item: Stored,
): Fields => (field.kind === "list" ? field.fields : (field.types[textOf(item.type)] ?? {}));

interface Inside {
  readonly fields: Fields;
  readonly values: Stored;
}

/** The items of a list, or the blocks of a page or a text, each with the fields that it has. */
export function itemsIn(field: FieldDefinition, value: Json): readonly Inside[] {
  switch (field.kind) {
    case "list":
    case "blocks":
      return (readItems(value) ?? []).map((item) => ({
        fields: insideOf(field, item),
        values: item,
      }));
    case "richText":
      return partsIn(documentIn(value)).flatMap((part) =>
        part.type === "block"
          ? [{ fields: field.blocks?.[part.attrs.block] ?? {}, values: part.attrs.values }]
          : [],
      );
    default:
      return [];
  }
}

/** A picture in wire form. */
export const describeImage = ({ id, url, width, height }: FoundFile, alt: string): Json => ({
  $image: { id, url, alt, width, height },
});

interface Decoding {
  readonly withPrivate: boolean;
  /**
   * Without it, a transcript is left out, because an hour of speech is long. One inside a list or a
   * text is always there, as the site's types say.
   */
  readonly whole: boolean;
  readonly fileOf: (use: FileUse) => FoundFile | undefined;
  /**
   * The currency in which a price is read, for a page. A price that has no amount in it comes in
   * its first one. Without it, a price has all its amounts, as staff edit them.
   */
  readonly currency?: string;
}

/** Turns stored values into those of the wire. It never fails, whatever an old release saved. */
export function decode(
  fields: Fields,
  stored: Stored,
  options: Decoding,
  isPrivate = false,
): Values {
  const { withPrivate, whole, fileOf } = options;

  const decodeImage = (value: Json, hidden: boolean): Json => {
    const [id = "", alt = ""] = readImage(value) ?? [];
    const file = fileOf({ id, private: hidden });
    return file ? describeImage(file, alt) : null;
  };
  const decodeFile = (id: string, hidden: boolean): Json => {
    const file = fileOf({ id, private: hidden });
    if (!file) return null;
    const { url, name, type, bytes } = file;
    return { $stored: { id, url, name, type, bytes } };
  };
  const decodeInside = (fields: Fields, values: Stored, hidden: boolean) =>
    decode(fields, values, { ...options, whole: true }, hidden);
  const decodeDocument = (
    blocks: { readonly [name: string]: Fields },
    value: Json,
    hidden: boolean,
  ) =>
    changeParts(value, ({ type, attrs }) =>
      type === "image"
        ? { image: decodeImage(attrs.image, hidden) }
        : { ...attrs, values: decodeInside(blocks[attrs.block] ?? {}, attrs.values, hidden) },
    );

  const decodePrice = (currencies: readonly string[], value: Json): Json => {
    const amounts = readAmounts(value) ?? {};
    const inOne = (currency: string) => {
      const minor = amounts[currency];
      return minor === undefined ? undefined : wireMoney(minor, currency);
    };
    if (options.currency === undefined)
      return Object.fromEntries(
        currencies.flatMap((currency) => {
          const amount = inOne(currency);
          return amount ? [[currency, amount]] : [];
        }),
      );
    return inOne(options.currency) ?? inOne(currencies[0] ?? "") ?? null;
  };

  const decodeValue = (field: FieldDefinition, value: Json, hidden: boolean): Json => {
    switch (field.kind) {
      case "image":
        return decodeImage(value, hidden);
      case "file":
        return decodeFile(textOf(value), hidden);
      case "transcript": {
        const [id = "", lines = [], plain = ""] = readTranscript(value) ?? [];
        const url = fileOf({ id, private: hidden })?.url ?? "";
        return { $transcript: { id, lines, plain, url } };
      }
      case "richText": {
        const [document = null, plain = ""] = readText(value) ?? [];
        return { $text: { document: decodeDocument(field.blocks ?? {}, document, hidden), plain } };
      }
      case "privateLink": {
        const token = textOf(value);
        return { $link: { token, url: field.path.replace("$token", token) } };
      }
      case "list":
      case "blocks":
        return (readItems(value) ?? []).map((item) => {
          const inside = decodeInside(insideOf(field, item), item, hidden);
          const { id = "", type = "" } = item;
          return field.kind === "list" ? { id, ...inside } : { id, type, ...inside };
        });
      case "amount":
        return fromAmount(value) ?? null;
      case "price":
        return decodePrice(field.currencies, value);
      case "select":
      case "reference":
        return value;
      default:
        return fromScalar(field, value);
    }
  };

  const values = Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
    const isSecret = field.kind === "privateLink" || ("private" in field && field.private === true);
    if ((isSecret && !withPrivate) || (field.kind === "transcript" && !whole)) return [];
    const value = storedOr(name, field, stored);
    if (value !== null) return [[name, decodeValue(field, value, isPrivate || isSecret)]];
    // Nobody has to ask whether a list is there before going through it.
    return [[name, field.kind === "list" || field.kind === "blocks" ? [] : null]];
  });
  return Object.fromEntries(values);
}
