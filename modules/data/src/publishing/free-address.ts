import { Database, staffRefusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { saveAll } from "../writing/parts.ts";
import { findContent, findEntry, type EntryName } from "./draft.ts";

export interface AddressName extends EntryName {
  readonly field: string;
  /** `null` for an address that all languages share. */
  readonly language: string | null;
  readonly slug: string;
}

const readSaved = rowsOf(
  Schema.Struct({ key: Schema.String, language: Schema.String, slug: Schema.String }),
);

/** Every address that an entry has or had, the newest first. The first of each field is its own. */
export const listAddresses = Effect.fnUntraced(function* (
  { name, fields }: Collection,
  id: string,
) {
  const { sql } = yield* Database;
  const saved = yield* readSaved(sql`
    SELECT key, language, slug FROM pakshi_addresses
    WHERE collection = ${name} AND entry = ${id} ORDER BY since DESC`);
  const names = new Map([...fields.values()].map(({ key, name: field }) => [key, field]));
  // An earlier release may have had a slug that this one doesn't.
  const rows = saved.flatMap(({ key, ...row }) => {
    const field = names.get(key);
    return field === undefined ? [] : [{ field, ...row }];
  });
  return rows.map(({ field, language, slug }, index) => ({
    field,
    language: language || null,
    slug,
    isCurrent: !rows
      .slice(0, index)
      .some((newer) => newer.field === field && newer.language === language),
  }));
});

/** Gives an old address away, so that another entry can have it. */
export const freeAddress = Effect.fn("data.freeAddress")(function* (address: AddressName) {
  const { sql } = yield* Database;
  const { name, fields } = yield* findContent(address.collection);
  yield* findEntry(address);
  const { id, field, slug } = address;
  const key = fields.get(field)?.key ?? "";
  const language = address.language ?? "";
  yield* saveAll([
    {
      refusal: staffRefusal("in_use", forStaff.said("address.inUse"), {
        collection: name,
        fields: [field],
      }),
      broken: sql`SELECT 1 WHERE ${slug} = (SELECT slug FROM pakshi_addresses
        WHERE collection = ${name} AND entry = ${id} AND key = ${key} AND language = ${language}
        ORDER BY since DESC LIMIT 1)`,
    },
    sql`DELETE FROM pakshi_addresses WHERE collection = ${name} AND entry = ${id}
      AND key = ${key} AND language = ${language} AND slug = ${slug}`,
  ]);
  return null;
});
