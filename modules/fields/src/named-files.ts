import type { Json } from "@repo/definition";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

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
        return filesInDocument(value);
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

/** Those in a formatted text, where a picture or a file can be at any depth. */
export function filesInDocument(value: Json): readonly string[] {
  if (Array.isArray(value)) return value.flatMap(filesInDocument);
  const object = Option.getOrUndefined(readObject(value));
  if (!object) return [];
  if (object.$image !== undefined) return [firstOf(object.$image)];
  if (Predicate.isString(object.$stored)) return [object.$stored];
  return Object.values(object).flatMap(filesInDocument);
}
