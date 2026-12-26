import type { Fields } from "@repo/definition";
import { WireText } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import { textOf, type Values } from "@repo/fields";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { slugsInPath } from "./rows.ts";

/** One language in which an entry is published, with its slugs in the order of the path. */
export type PublishedIn = readonly [language: string, ...slugs: string[]];

/** What staff wrote for search engines. The picture is kept like that of an image field. */
export const Seo = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  image: Schema.optionalKey(Schema.Tuple([Schema.String, Schema.String])),
});
export type Seo = typeof Seo.Type;
export const writeSeo = Schema.encodeSync(Schema.fromJsonString(Seo));

/** The path of an entry's page, such as "/fr/news/budget-2027". */
export function pathOf(collection: Collection, [language, ...slugs]: PublishedIn) {
  const names = slugsInPath(collection);
  return (collection.definition.path ?? "").replaceAll(/\$(\w+)/gu, (all, name: string) =>
    name === "language" ? language : (slugs[names.indexOf(name)] ?? all),
  );
}

const readImage = Schema.decodeUnknownOption(Schema.Struct({ $image: Schema.JsonObject }));
const readText = Schema.decodeUnknownOption(WireText);
const readRows = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** The texts and pictures of an entry as visitors see it, in the order of its fields. */
function* partsOf(
  fields: Fields,
  values: Values,
): Generator<{ short: string } | { long: string } | { image: Json }> {
  for (const [name, field] of Object.entries(fields)) {
    const value = values[name] ?? null;
    if (value === null) continue;
    if (field.kind === "text" && !field.format && Predicate.isString(value))
      yield field.multiline ? { long: value } : { short: value };
    if (field.kind === "image") yield { image: value };
    if (field.kind === "richText") {
      const text = Option.getOrUndefined(readText(value))?.$text;
      yield { long: text?.plain ?? "" };
      yield* imagesIn(text?.document ?? null);
    }
    if (field.kind === "group")
      yield* partsOf(
        field.fields,
        Option.getOrElse(readObject(value), () => ({})),
      );
    if (field.kind === "list" || field.kind === "blocks")
      for (const item of Option.getOrElse(readRows(value), () => []))
        yield* partsOf(
          field.kind === "list" ? field.fields : (field.types[textOf(item.type)] ?? {}),
          item,
        );
  }
}

function* imagesIn(document: Json): Generator<{ image: Json }> {
  if (Option.isSome(readImage(document))) yield { image: document };
  else if (Array.isArray(document)) for (const inside of document) yield* imagesIn(inside);
  else
    for (const inside of Object.values(Option.getOrElse(readObject(document), () => ({}))))
      yield* imagesIn(inside);
}

/** Search engines cut a description at about this length. */
const descriptionLength = 160;
function shorten(text: string) {
  const line = text.replaceAll(/\s+/gu, " ").trim();
  if (line.length <= descriptionLength) return line;
  const cut = line.slice(0, descriptionLength);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1))}…`;
}

/** What an entry says about itself: its first text, its first longer one and its first picture. */
export function seoFrom({ definition }: Collection, values: Row) {
  let title = "";
  let description = "";
  let image: Json = null;
  for (const part of partsOf(definition.fields, values)) {
    if ("image" in part) image ??= part.image;
    else if ("long" in part) description ||= shorten(part.long);
    else title ||= part.short;
  }
  return { title, description, image };
}

/** What `seoHead` puts into a page. What staff left empty comes from the entry itself. */
export function seoOf(
  collection: Collection,
  /** As visitors see them, without what is private or hidden. */
  values: Row,
  written: { readonly title?: string; readonly description?: string; readonly image?: Json },
  address: PublishedIn,
  published: readonly PublishedIn[],
  siteName: string,
): Json {
  const own = seoFrom(collection, values);
  const description = written.description || own.description;
  return {
    title: written.title || own.title || description || siteName,
    description,
    image: written.image ?? own.image,
    url: { $path: pathOf(collection, address) },
    languages: published.map((other) => ({
      language: other[0],
      url: { $path: pathOf(collection, other) },
    })),
  };
}
