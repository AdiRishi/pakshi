import { Database, staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { orRefuse, refuseIf } from "../refusals.ts";
import { findContent, findEntry, type EntryName } from "./draft.ts";

export interface AddressName extends EntryName {
  readonly field: string;
  /** `null` for an address that all languages share. */
  readonly language: string | null;
  readonly slug: string;
}

/** Every address that an entry has or had, the newest first. The first of each field is its own. */
export const listAddresses = Effect.fnUntraced(function* ({ collection, id }: EntryName) {
  const { sql } = yield* Database;
  const rows = yield* sql<{ field: string; language: string; slug: string }>`
    SELECT field, language, slug FROM pakshi_addresses
    WHERE collection = ${collection} AND entry = ${id} ORDER BY since DESC`;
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
  const { name } = yield* findContent(address.collection);
  yield* findEntry(address);
  const { id, field, slug } = address;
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
        WHERE collection = ? AND entry = ? AND field = ? AND language = ?
        ORDER BY since DESC LIMIT 1)`,
      [slug, name, id, field, language],
    ),
    sql`DELETE FROM pakshi_addresses WHERE collection = ${name} AND entry = ${id}
      AND field = ${field} AND language = ${language} AND slug = ${slug}`,
  ]).pipe(Effect.catchTag("RuleBroken", orRefuse));
  return null;
});
