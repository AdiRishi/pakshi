import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { orRefuse, refuseIf } from "../refusals.ts";
import type { Collection } from "../schema/layout.ts";
import { findContent, findEntry, type EntryName } from "./draft.ts";

export interface AddressName extends EntryName {
  readonly field: string;
  /** `null` for an address that all languages share. */
  readonly language: string | null;
  readonly slug: string;
}

/** Every address that an entry has or had, the newest first. The first of each field is its own. */
export const listAddresses = Effect.fnUntraced(function* (
  { name, fields }: Collection,
  id: string,
) {
  const { sql } = yield* Database;
  const saved = yield* sql<{ key: string; language: string; slug: string }>`
    SELECT key, language, slug FROM pakshi_addresses
    WHERE collection = ${name} AND entry = ${id} ORDER BY since DESC`;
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
  const { batch, sql } = yield* Database;
  const refuse = yield* refuseIf;
  const { name, fields } = yield* findContent(address.collection);
  yield* findEntry(address);
  const { id, field, slug } = address;
  const key = fields.get(field)?.key ?? "";
  const language = address.language ?? "";
  yield* batch([
    refuse(
      staffRefusal(
        "in_use",
        {
          en: "This page has the address now. Give it another one first.",
          fr: "Cette page a cette adresse en ce moment. Donnez-lui-en d'abord une autre.",
        },
        { collection: name, fields: [field] },
      ),
      `SELECT 1 WHERE ? = (SELECT slug FROM pakshi_addresses
        WHERE collection = ? AND entry = ? AND key = ? AND language = ?
        ORDER BY since DESC LIMIT 1)`,
      [slug, name, id, key, language],
    ),
    sql`DELETE FROM pakshi_addresses WHERE collection = ${name} AND entry = ${id}
      AND key = ${key} AND language = ${language} AND slug = ${slug}`,
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
  return null;
});
