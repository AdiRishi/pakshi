import * as Schema from "effect/Schema";

import { withoutHidden } from "../conditions/hidden.ts";
import { valueOf } from "../conditions/sql.ts";
import { holdsMany, isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import type { Stored } from "../values/encode.ts";

/** A row of a collection's table, as D1 returns it. */
export interface SavedRow {
  readonly [column: string]: string | number | null;
}

export const parseMore = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));
const parseList = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.Json)));

const systemColumns = {
  content: ["id", "language", "published_at", "seo"],
  records: ["id", "version", "created_at", "updated_at", "account_id", "payment_id"],
};

/** The slugs in the address of a page, as in "/$language/news/$slug". */
export const slugsInPath = ({ definition, fields }: Collection) =>
  [...(definition.path ?? "").matchAll(/\$(\w+)/gu)]
    .flatMap(([, name]) => name ?? [])
    .filter((name) => fields.has(name));

/** SQL for the addresses of an entry, as `parseAddresses` reads them. */
export function addressesOf(collection: Collection, alias: string) {
  const slugs = slugsInPath(collection).map((name) => `, ${valueOf(collection, name, "l")}`);
  return `(SELECT json_group_array(json_array(l.language${slugs.join("")}))
    FROM ${collection.source} l WHERE l.id = ${alias}.id)`;
}
export const parseAddresses = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.String])),
  ),
);

/** What a read selects. A page needs its address in every language, so those come along. */
export function columnsOf(collection: Collection, alias: string, whole: boolean) {
  const { definition, fields } = collection;
  const long = [...fields.values()].filter(({ field }) => field.kind === "transcript");
  const more =
    whole || !long.length
      ? `${alias}.more`
      : `json_remove(${alias}.more, ${long.map(({ key }) => literal(`$."${key}"`)).join(", ")}) AS more`;
  const columns = [
    ...systemColumns[isContent(definition) ? "content" : "records"].map(
      (column) => `${alias}.${column}`,
    ),
    ...[...fields.values()].flatMap(({ key, place }) =>
      place === "column" ? [`${alias}.${identifier(key)}`] : [],
    ),
    more,
  ];
  if (isContent(definition)) columns.push(`${addressesOf(collection, alias)} AS languages`);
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
  return withoutHidden(collection, { ...stored, ...Object.fromEntries(slugs) });
}
