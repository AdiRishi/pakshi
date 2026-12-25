import type { Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { partsIn } from "../text/rich-text.ts";
import { textOf } from "./scalars.ts";
import type { Stored } from "./values.ts";

const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** What a key such as `photo:image` says that its value is. */
const kindIn = (key: string) => key.split(":")[1] ?? "";
const firstOf = (value: Json) => textOf(Array.isArray(value) ? value[0] : value);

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
        return partsIn(Array.isArray(value) ? (value[0] ?? null) : null).flatMap((part) =>
          part.type === "image" ? [firstOf(part.attrs.image)] : namedFiles(part.attrs.values),
        );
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
