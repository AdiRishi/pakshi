import { holdsMany, Stored, textOf } from "@repo/fields";
import { checkRows, rowsOf } from "@repo/module/runtime";
import * as Schema from "effect/Schema";

import { withoutHidden } from "../conditions/hidden.ts";
import { valueOf } from "../conditions/sql.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { needsAddresses, type Selected } from "./select.ts";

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

/** SQL for when staff published a change to what was online already, or `NULL` if they never did. */
const changedOf = ({ name }: Collection, alias: string) =>
  `(SELECT CASE WHEN count(*) > 1 THEN max(v.published_at) END FROM pakshi_versions v
    WHERE v.collection = ${literal(name)} AND v.entry = ${alias}.id AND v.published_at IS NOT NULL)`;

/** What a read selects. Some of it is a query for each entry, unless nobody asks for it. */
export function columnsOf(
  collection: Collection,
  alias: string,
  whole: boolean,
  needs: Selected["needs"] = () => true,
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
  // Whose it is decides who may open it, also if nobody is told.
  if (collection.latest) columns.push(`${alias}.account_id`, `${alias}.payment_id`);
  if (collection.approved)
    columns.push(
      `(SELECT json_object('state', m.state, 'note', m.note, 'since', m.since,
        'version', m.version) FROM pakshi_moderated m
        WHERE m.collection = ${literal(collection.name)} AND m.id = ${alias}.id) AS moderation`,
      `EXISTS (SELECT 1 FROM ${identifier(collection.approved.table)} a
        WHERE a.id = ${alias}.id) AS is_online`,
    );
  if (isContent(definition) && needsAddresses(needs))
    columns.push(`${addressesOf(collection, alias)} AS languages`);
  if (isContent(definition) && needs("updatedAt"))
    columns.push(`${changedOf(collection, alias)} AS changed_at`);
  return columns.join(", ");
}

const readModeration = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      state: Schema.Literals(["waiting", "sent_back"]),
      note: Schema.NullOr(Schema.String),
      since: Schema.Int,
      version: Schema.String,
    }),
  ),
);
/** How the latest version of a record stands. What nothing is kept about is as staff approved it. */
export const moderationOf = ({ moderation, is_online: isOnline }: SavedRow) => ({
  ...(moderation == null
    ? { state: "approved" as const, note: null, since: null, version: null }
    : readModeration(moderation)),
  isOnline: isOnline === 1,
});

/** Only what the site may see. A record that somebody still pays for isn't there yet. */
export const visible = ({ definition }: Collection, alias: string) =>
  isContent(definition) ? "1" : `${alias}.deleted_at IS NULL AND ${alias}.held_until IS NULL`;

/** All values of a row by their key, also those that this release doesn't know or hides. */
export function valuesIn(collection: Collection, row: SavedRow): Stored {
  const values = [...collection.fields.values()].flatMap(({ key, place, field }) => {
    const value = row[key] ?? null;
    if (place !== "column") return [];
    return [[key, value !== null && holdsMany(field) ? parseList(value) : value] as const];
  });
  return { ...parseMore(row.more ?? "{}"), ...Object.fromEntries(values) };
}

/** The values of a row by their key, without those that are hidden. */
export function storedIn(collection: Collection, row: SavedRow): Stored {
  const stored = valuesIn(collection, row);
  const slugs = [...collection.fields.values()].flatMap(({ key, field }) =>
    field.kind === "slug" && stored[key] == null ? [[key, row.id ?? ""] as const] : [],
  );
  const all = { ...stored, ...Object.fromEntries(slugs) };
  return withoutHidden(collection, all, textOf(row.language));
}
