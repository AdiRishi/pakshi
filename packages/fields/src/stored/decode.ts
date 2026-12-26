import { addressLines } from "@repo/addresses/world";
import type { FieldDefinition, Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { Accepts, DescribedFile } from "@repo/files";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { readAddress } from "../address.ts";
import { amountsOf, keptAmounts } from "../money.ts";
import { changeLinks, changeParts, linkedFile, linkedFiles, partsIn } from "../text/rich-text.ts";
import { acceptsOf, anImage, anyFile } from "./accepts.ts";
import { keyOf } from "./keys.ts";
import { fallbackOf, fromScalar, isOptional, textOf } from "./scalars.ts";
import { Stored, storedInside, type StoredValue, type Values } from "./values.ts";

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
export const readItems = orNothing(Schema.Array(Stored));

export type FoundFile = Omit<DescribedFile, "isInLibrary">;

export interface FileUse {
  readonly id: string;
  readonly private: boolean;
  /** What else could stand here. Anything can be the end of a link. */
  readonly accepts: Accepts;
  /** What a picture shows, as somebody described it here. */
  readonly alt?: string;
}

/** The value of a field, or what stands in for it in an entry that was saved without it. */
export const storedOr = (name: string, field: FieldDefinition, stored: Stored): StoredValue =>
  stored[keyOf(name, field)] ?? (isOptional(field) ? null : (fallbackOf(field) ?? null));

const pictureUse = (value: Json, isPrivate: boolean): readonly FileUse[] => {
  const [id, alt] = readImage(value) ?? [];
  return id === undefined
    ? []
    : [{ id, private: isPrivate, accepts: anImage, ...(alt !== undefined && { alt }) }];
};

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
        return [{ id: textOf(value), private: hidden, accepts: acceptsOf(field) }];
      case "image":
        return pictureUse(value, hidden);
      case "link": {
        const file = linkedFile(textOf(value));
        return file ? [{ id: file.id, private: false, accepts: anyFile }] : [];
      }
      case "transcript":
        return [{ id: readTranscript(value)?.[0] ?? "", private: hidden, accepts: anyFile }];
      case "richText":
        return [
          ...partsIn(documentIn(value)).flatMap((part) => {
            return part.type === "image" ? pictureUse(part.attrs.image, hidden) : [];
          }),
          // A link has the public address, wherever it stands.
          ...linkedFiles(documentIn(value)).map((id) => ({ id, private: false, accepts: anyFile })),
          ...inItems(),
        ];
      default:
        return inItems();
    }
  });
}

const documentIn = (value: Json) => readText(value)?.[0] ?? null;

export const insideOf = (
  field: Extract<FieldDefinition, { kind: "list" | "blocks" | "group" }>,
  item: Values,
): Fields => (field.kind === "blocks" ? (field.types[textOf(item.type)] ?? {}) : field.fields);

interface Inside {
  /** What tells it from the others. It stays the same while staff move it or change what it has. */
  readonly id: string;
  readonly fields: Fields;
  readonly values: Stored;
}

/** The items of a list, the blocks of a page or a text, or a group, each with the fields that it has. */
export function itemsIn(field: FieldDefinition, value: Json): readonly Inside[] {
  switch (field.kind) {
    case "list":
    case "blocks":
    case "group":
      return (readItems(value) ?? []).map((item) => ({
        // There is only one in a group.
        id: field.kind === "group" ? "group" : textOf(item.id),
        fields: insideOf(field, item),
        values: item,
      }));
    case "richText":
      return partsIn(documentIn(value)).flatMap((part) =>
        part.type === "block"
          ? [
              {
                id: part.attrs.id,
                fields: field.blocks?.[part.attrs.block] ?? {},
                values: storedInside(part.attrs.values),
              },
            ]
          : [],
      );
    default:
      return [];
  }
}

/**
 * A picture in wire form. Where the place doesn't say what it shows, the library does, in the first
 * of these languages that it has.
 */
export const describeImage = (
  { id, url, width, height, focus, alt }: FoundFile,
  own: string,
  languages: readonly string[] = [],
): Json => {
  const said = [own, ...languages.map((one) => alt[one] ?? "")].find((one) => one.trim()) ?? "";
  return { $image: { id, url, alt: said, width, height, focus: { ...focus } } };
};

type FileOf = (use: Pick<FileUse, "id" | "private">) => FoundFile | undefined;
const isHidden = (field: FieldDefinition) => "private" in field && field.private === true;

/** Whether subtitles are of what their recording was before somebody replaced it. */
export function isOutdated(
  fields: Fields,
  field: FieldDefinition,
  stored: Stored,
  value: Json,
  fileOf: FileOf,
  isPrivate = false,
) {
  if (field.kind !== "transcript" || field.from === undefined) return false;
  const source = fields[field.from];
  const recording =
    source &&
    fileOf({
      id: textOf(stored[keyOf(field.from, source)] ?? null),
      private: isPrivate || isHidden(source),
    });
  const words = fileOf({
    id: readTranscript(value)?.[0] ?? "",
    private: isPrivate || isHidden(field),
  });
  return Boolean(words && recording?.replacedAt && words.addedAt < recording.replacedAt);
}

interface Decoding {
  readonly withPrivate: boolean;
  /** A personal copy omits bearer links, other accounts and other email addresses, also inside lists. */
  readonly copyingFor?: readonly string[];
  /**
   * Without it, a transcript is left out, because an hour of speech is long. One inside a list or a
   * text is always there, as the site's types say.
   */
  readonly whole: boolean;
  /** For visitors, who get the description of the library where the page has none of its own. */
  readonly languages?: readonly string[];
  readonly fileOf: FileOf;
  /**
   * The currencies in which a price is read for a page, the best one first. A price that has no
   * amount in any of them comes in the first currency of its field that it has one in. Without this,
   * a price has every amount that is kept, as staff edit them, also one in a currency that the site
   * has dropped.
   */
  readonly currencies?: readonly string[];
  /** Where a link leads now, for a page. Without it, each is as staff chose it. */
  readonly leadsTo?: (link: string) => Json | undefined;
  /** In whose language an address names its country. */
  readonly locale?: string;
  /** Which fields somebody asks for. Without it, all of them. */
  readonly needs?: (name: string) => boolean;
}

/** Turns stored values into those of the wire. It never fails, whatever an old release saved. */
export function decode(
  fields: Fields,
  stored: Stored,
  options: Decoding,
  isPrivate = false,
): Values {
  const {
    withPrivate,
    whole,
    languages,
    fileOf,
    leadsTo,
    locale = "en",
    needs = () => true,
  } = options;

  const decodeImage = (value: Json, hidden: boolean): Json => {
    const [id = "", alt = ""] = readImage(value) ?? [];
    const file = fileOf({ id, private: hidden });
    return file ? describeImage(file, alt, languages) : null;
  };
  const decodeFile = (id: string, hidden: boolean): Json => {
    const file = fileOf({ id, private: hidden });
    if (!file) return null;
    const { url, name, type, bytes } = file;
    return { $stored: { id, url, name, type, bytes } };
  };
  /** A file that is gone leaves the words of its link. */
  const addressOf = (link: string): Json | undefined => {
    const linked = linkedFile(link);
    if (!linked) return leadsTo ? leadsTo(link) : link;
    const file = fileOf({ id: linked.id, private: false });
    const address = file && `${file.url}${linked.ending}`;
    return address && leadsTo ? { $path: address } : address;
  };
  const decodeInside = (fields: Fields, values: Stored, hidden: boolean) =>
    // Whoever chose a list or a group gets all of it. What is inside has names of its own.
    decode(fields, values, { ...options, whole: true, needs: () => true }, hidden);
  const decodeDocument = (
    blocks: { readonly [name: string]: Fields },
    value: Json,
    hidden: boolean,
  ) =>
    changeParts(changeLinks(value, addressOf), ({ type, attrs }) =>
      type === "image"
        ? { image: decodeImage(attrs.image, hidden) }
        : {
            ...attrs,
            values: decodeInside(blocks[attrs.block] ?? {}, storedInside(attrs.values), hidden),
          },
    );

  const decodeValue = (field: FieldDefinition, value: StoredValue, hidden: boolean): Json => {
    switch (field.kind) {
      case "image":
        return decodeImage(value, hidden);
      case "file":
        return decodeFile(textOf(value), hidden);
      case "link":
        return addressOf(textOf(value)) ?? null;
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
      case "group":
        return decodeInside(field.fields, readItems(value)?.[0] ?? {}, hidden);
      case "address": {
        const address = readAddress(value);
        return address && { ...address, lines: addressLines(address, locale) };
      }
      case "json":
        return { $json: Array.isArray(value) ? (value[0] ?? null) : null };
      case "amount":
        return amountsOf(field, value)[0] ?? null;
      case "price": {
        if (options.currencies === undefined)
          return Object.fromEntries(keptAmounts(value).map((amount) => [amount.$money[1], amount]));
        const amounts = amountsOf(field, value);
        const [best] = options.currencies.flatMap(
          (wanted) => amounts.find(({ $money: [, currency] }) => currency === wanted) ?? [],
        );
        return best ?? amounts[0] ?? null;
      }
      case "select":
      case "reference":
        return value;
      default:
        return fromScalar(field, value);
    }
  };

  const values = Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
    if (options.copyingFor && (field.kind === "privateLink" || field.kind === "account")) return [];
    const isSecret = field.kind === "privateLink" || ("private" in field && field.private === true);
    if (!needs(name) || (isSecret && !withPrivate) || (field.kind === "transcript" && !whole))
      return [];
    const value = isOutdated(
      fields,
      field,
      stored,
      stored[keyOf(name, field)] ?? null,
      fileOf,
      isPrivate,
    )
      ? null
      : storedOr(name, field, stored);
    if (
      options.copyingFor &&
      field.kind === "text" &&
      field.format === "email" &&
      typeof value === "string" &&
      !options.copyingFor.includes(value.toLowerCase())
    )
      return [];
    if (value !== null) return [[name, decodeValue(field, value, isPrivate || isSecret)]];
    // Nobody has to ask whether a list is there before going through it.
    return [[name, field.kind === "list" || field.kind === "blocks" ? [] : null]];
  });
  return Object.fromEntries(values);
}
