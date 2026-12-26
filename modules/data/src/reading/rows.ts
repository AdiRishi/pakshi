import { holdsMany, Stored, textOf } from "@repo/fields";
import { checkRows, rowsOf } from "@repo/module/runtime";
import * as Schema from "effect/Schema";

import { withoutHidden } from "../conditions/hidden.ts";
import { valueOf } from "../conditions/sql.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";

/** A row of a collection's table, as the database returns it. */
const SavedRow = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
);
export type SavedRow = typeof SavedRow.Type;
export const readSaved = rowsOf(SavedRow);
export const checkSaved = checkRows(SavedRow);

export const parseMore = Schema.decodeUnknownSync(Schema.fromJsonString(Stored));
const parseList = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.Json)));

/** The names in the address of a page besides its language: slugs, or `id`. */
export const slugsInPath = ({ definition, fields }: Collection) =>
  [...(definition.path ?? "").matchAll(/\$(\w+)/gu)]
    .flatMap(([, name]) => name ?? [])
    .filter((name) => name === "id" || fields.has(name));

/** SQL for the addresses of an entry, as `Addresses` reads them. */
export function addressesOf(collection: Collection, alias: string) {
  const slugs = slugsInPath(collection).map((name) => `, ${valueOf(collection, name, "l")}`);
  return `(SELECT json_group_array(json_array(l.language${slugs.join("")}))
    FROM ${collection.everyLanguage ?? collection.source} l WHERE l.id = ${alias}.id)`;
}
export const Addresses = Schema.fromJsonString(
  Schema.Array(Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.String])),
);
export const parseAddresses = Schema.decodeUnknownSync(Addresses);

/** What a read selects. A page needs its address in every language, unless nobody asks for it. */
export function columnsOf(
  collection: Collection,
  alias: string,
  whole: boolean,
  withAddresses = true,
) {
  const { definition, fields, system } = collection;
  const long = [...fields.values()].filter(({ field }) => field.kind === "transcript");
  const more =
    whole || !long.length
      ? `${alias}.more`
      : `json_remove(${alias}.more, ${long.map(({ key }) => literal(`$."${key}"`)).join(", ")}) AS more`;
  const columns = [
    ...[...system.values(), ...(isContent(definition) ? ["language", "seo"] : [])].map(
      (column) => `${alias}.${column}`,
    ),
    ...[...fields.values()].flatMap(({ key, place }) =>
      place === "column" ? [`${alias}.${identifier(key)}`] : [],
    ),
    more,
  ];
  if (isContent(definition) && withAddresses)
    columns.push(`${addressesOf(collection, alias)} AS languages`);
  return columns.join(", ");
}

/** Only what the site may see. A record that somebody still pays for isn't there yet. */
export const visible = ({ definition }: Collection, alias: string) =>
  isContent(definition) ? "1" : `${alias}.deleted_at IS NULL AND ${alias}.held_until IS NULL`;

/** The values of a row by their key, without those that are hidden. */
export function storedIn(collection: Collection, row: SavedRow): Stored {
  const values = [...collection.fields.values()].flatMap(({ key, place, field }) => {
    const value = row[key] ?? null;
    if (place !== "column") return [];
    return [[key, value !== null && holdsMany(field) ? parseList(value) : value] as const];
  });
  const stored: Stored = { ...parseMore(row.more ?? "{}"), ...Object.fromEntries(values) };
  const slugs = [...collection.fields.values()].flatMap(({ key, field }) =>
    field.kind === "slug" && stored[key] == null ? [[key, row.id ?? ""] as const] : [],
  );
  const all = { ...stored, ...Object.fromEntries(slugs) };
  return withoutHidden(collection, all, textOf(row.language));
}
