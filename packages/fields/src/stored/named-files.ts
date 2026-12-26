import type { Json } from "@repo/definition/wire";
import { publicIdIn } from "@repo/files";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { changeLinks, changeParts, linkedFile, linkedFiles, partsIn } from "../text/rich-text.ts";
import { textOf } from "./scalars.ts";
import type { Stored } from "./values.ts";

const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** What a key such as `photo:image` says that its value is. */
const kindIn = (key: string) => key.split(":")[1] ?? "";
const firstOf = (value: Json) => textOf(Array.isArray(value) ? value[0] : value);

const documentOf = (value: Json) => (Array.isArray(value) ? (value[0] ?? null) : null);

/** Whether the value under this key can name files. */
export const canNameFiles = (key: string) =>
  ["image", "file", "transcript", "richText", "list", "blocks"].includes(kindIn(key));

/**
 * The IDs of all files that some stored values name. It reads the keys and asks no definition, so
 * that a release never lets go of the files of a field that only another release knows.
 */
export function namedFiles(stored: Stored): readonly string[] {
  const all = Object.entries(stored).flatMap(([key, value]): readonly string[] => {
    if (value === null) return [];
    switch (kindIn(key)) {
      case "image":
      case "transcript":
      case "file":
        return [firstOf(value)];
      case "richText":
        return [
          ...partsIn(documentOf(value)).flatMap((part) =>
            part.type === "image" ? [firstOf(part.attrs.image)] : namedFiles(part.attrs.values),
          ),
          ...linkedFiles(documentOf(value)),
        ];
      case "list":
      case "blocks":
        return (Array.isArray(value) ? value : []).flatMap((item: Json) =>
          namedFiles(Option.getOrElse(readObject(item), () => ({}))),
        );
      default:
        return [];
    }
  });
  return [...new Set(all.filter(Boolean))];
}

/** The addresses of files in the texts of some stored values, such as in one for a web address. */
export function addressesIn(stored: Stored): readonly string[] {
  return Object.entries(stored).flatMap(([key, value]): readonly string[] => {
    switch (kindIn(key)) {
      case "text":
        return publicIdIn(textOf(value)) === undefined ? [] : [textOf(value)];
      case "richText":
        return partsIn(documentOf(value)).flatMap((part) =>
          part.type === "block" ? addressesIn(part.attrs.values) : [],
        );
      case "list":
      case "blocks":
        return (Array.isArray(value) ? value : []).flatMap((item: Json) =>
          addressesIn(Option.getOrElse(readObject(item), () => ({}))),
        );
      default:
        return [];
    }
  });
}

/** The same values without these files. A text loses their pictures, and a field is empty. */
export function withoutFiles(stored: Stored, gone: ReadonlySet<string>): Stored {
  const clean = (key: string, value: Json): Json => {
    if (value === null) return null;
    switch (kindIn(key)) {
      case "image":
      case "transcript":
      case "file":
        return gone.has(firstOf(value)) ? null : value;
      case "richText": {
        const [document = null, ...rest]: readonly Json[] = Array.isArray(value) ? value : [];
        const cleaned = changeParts(document, ({ type, attrs }) =>
          type === "image"
            ? gone.has(firstOf(attrs.image))
              ? undefined
              : attrs
            : { ...attrs, values: withoutFiles(attrs.values, gone) },
        );
        const unlinked = changeLinks(cleaned, (link) =>
          gone.has(linkedFile(link)?.id ?? "") ? undefined : link,
        );
        return [unlinked, ...rest];
      }
      case "list":
      case "blocks":
        return (Array.isArray(value) ? value : []).map((item: Json) =>
          withoutFiles(
            Option.getOrElse(readObject(item), () => ({})),
            gone,
          ),
        );
      default:
        return value;
    }
  };
  return Object.fromEntries(Object.entries(stored).map(([key, value]) => [key, clean(key, value)]));
}
